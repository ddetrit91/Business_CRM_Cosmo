import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit, type AuditAction } from "../audit/service";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { recountBonuses } from "../bonuses/service";
import type { Db } from "../db/client";
import { financeTransactions, orderItems, orders, returnItems, returns, type Order, type Return } from "../db/schema";
import { AppError, fieldError, notFound } from "../errors";
import { noticeOverpaid } from "../finance/notices";
import { once } from "../idempotency";
import { notify, settleNotices } from "../notifications/service";
import { addEvent, assertStatus, lockOrder } from "../orders/access";
import { orderNumber, returnedPart } from "../orders/calc";
import { takeBackSold } from "../stock/levels";
import { id, isId, optionalText, text } from "../validation";

const count = z.number("required").int("whole_number").min(0, "not_negative").max(1_000_000, "too_big");
export const createReturnInput = z
  .object({
    orderId: id,
    reason: z.enum(["damaged", "wrong_item", "not_needed", "other"], "required"),
    comment: optionalText(500).default(null),
    items: z.array(z.object({ orderItemId: id, quantity: count.min(1, "quantity_min") }), "required").min(1, "return_empty").max(200, "too_big"),
  })
  .refine((input) => input.reason !== "other" || input.comment, { path: ["comment"], message: "required" });
export const rejectInput = z.object({ reason: text(3, 500) });
export const completeReturnInput = z.object({ items: z.array(z.object({ id, good: count, damaged: count }), "required").min(1, "return_empty").max(200, "too_big") });

export const returnNumber = (number: number) => `RET-${String(number).padStart(6, "0")}`;

/** Сколько каждого товара заказа уже приняли обратно. */
export async function returnedQuantities(tx: Db, orderId: string) {
  const rows = await tx
    .select({ orderItemId: returnItems.orderItemId, value: sql<number>`sum(${returnItems.good} + ${returnItems.damaged})`.mapWith(Number) })
    .from(returnItems)
    .innerJoin(returns, eq(returns.id, returnItems.returnId))
    .where(and(eq(returns.orderId, orderId), eq(returns.status, "completed")))
    .groupBy(returnItems.orderItemId);
  return new Map(rows.map((row) => [row.orderItemId, row.value]));
}

const audit = (tx: Db, actor: Actor, action: AuditAction, item: Return, order: Order, after: Record<string, unknown> = {}) =>
  writeAudit(tx, { actorId: actor.id, action, entityType: "return", entityId: item.id, entityName: returnNumber(item.number), after: { order: orderNumber(order.number), ...after }, ip: actor.ip });

/** Заявка ничего не меняет: ни склад, ни деньги, ни баллы. */
export async function createReturn(db: Db, actor: Actor, key: string, { orderId, items, ...input }: z.infer<typeof createReturnInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["return", orderId, items, input], async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId);
    assertStatus(order, "delivered");
    const [open] = await tx.select({ id: returns.id }).from(returns).where(and(eq(returns.orderId, order.id), inArray(returns.status, ["requested", "approved"])));
    if (open) throw new AppError(409, "return_exists");

    const lines = new Map((await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id))).map((line) => [line.id, line]));
    const returned = await returnedQuantities(tx, order.id);
    const seen = new Set<string>();
    items.forEach(({ orderItemId, quantity }, index) => {
      const line = lines.get(orderItemId);
      if (!line || seen.has(orderItemId)) throw fieldError(`items.${index}.quantity`, "invalid_value");
      seen.add(orderItemId);
      const available = line.quantity - (returned.get(line.id) ?? 0);
      if (quantity > available) throw fieldError(`items.${index}.quantity`, "return_too_many", 409, { available });
    });

    const [created] = await tx.insert(returns).values({ ...input, orderId: order.id, createdBy: actor.id }).returning();
    await tx.insert(returnItems).values(items.map((item) => ({ ...item, returnId: created!.id })));
    const number = returnNumber(created!.number);
    await addEvent(tx, actor, order.id, "return_requested", { return: number, returnReason: input.reason }, input.comment);
    await notify(tx, { type: "return_requested", key: `return_requested:${created!.id}`, admins: true, except: actor.id, href: `/returns/${created!.id}`, params: { number, order: orderNumber(order.number) } });
    return { id: created!.id, number };
  });
}

/** Блокирует клиента и заказ в общем порядке, затем перечитывает возврат. */
async function lockReturn(tx: Db, actor: Actor, returnId: string, ...allowed: Return["status"][]) {
  const read = async () => (isId(returnId) ? await tx.select().from(returns).where(eq(returns.id, returnId)) : [])[0];
  const found = await read();
  if (!found) throw notFound();
  const { order, client } = await lockOrder(tx, actor, found.orderId);
  const item = await read();
  if (!item || !allowed.includes(item.status)) throw new AppError(409, "return_status");
  return { item, order, client };
}

/** Ответ на заявку получает ответственный за заказ. Остальным администраторам она больше не нужна. */
async function tellOwner(tx: Db, actor: Actor, type: "return_approved" | "return_rejected" | "return_completed", item: Return, order: Order) {
  await settleNotices(tx, `return_requested:${item.id}`);
  await notify(tx, { type, key: `${type}:${item.id}`, employees: [order.ownerId], except: actor.id, href: `/returns/${item.id}`, params: { number: returnNumber(item.number), order: orderNumber(order.number) } });
}

export async function approveReturn(db: Db, actor: Actor, returnId: string, key: string) {
  assertAdmin(actor);
  return once(db, actor, key, ["return_approve", returnId], async (tx) => {
    const { item, order } = await lockReturn(tx, actor, returnId, "requested");
    await tx.update(returns).set({ status: "approved", approvedBy: actor.id, approvedAt: new Date() }).where(eq(returns.id, item.id));
    await addEvent(tx, actor, order.id, "return_approved", { return: returnNumber(item.number) });
    await audit(tx, actor, "return_approved", item, order);
    await tellOwner(tx, actor, "return_approved", item, order);
    return { id: item.id };
  });
}

/** Отклонить можно и согласованную заявку: клиент передумал или не привёз товар. */
export async function rejectReturn(db: Db, actor: Actor, returnId: string, key: string, { reason }: z.infer<typeof rejectInput>) {
  assertAdmin(actor);
  return once(db, actor, key, ["return_reject", returnId, reason], async (tx) => {
    const { item, order } = await lockReturn(tx, actor, returnId, "requested", "approved");
    await tx.update(returns).set({ status: "rejected", rejectReason: reason, closedBy: actor.id, closedAt: new Date() }).where(eq(returns.id, item.id));
    await addEvent(tx, actor, order.id, "return_rejected", { return: returnNumber(item.number) }, reason);
    await audit(tx, actor, "return_rejected", item, order, { comment: reason });
    await tellOwner(tx, actor, "return_rejected", item, order);
    return { id: item.id };
  });
}

/** Товар принят. Склад, деньги и баллы меняются одной транзакцией. */
export async function completeReturn(db: Db, actor: Actor, returnId: string, key: string, input: z.infer<typeof completeReturnInput>) {
  assertAdmin(actor);
  return once(db, actor, key, ["return_complete", returnId, input], async (tx) => {
    const { item, order } = await lockReturn(tx, actor, returnId, "approved");
    const rows = await tx
      .select({ line: orderItems, requested: returnItems })
      .from(returnItems)
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(eq(returnItems.returnId, item.id))
      .orderBy(asc(orderItems.productId));
    const returned = await returnedQuantities(tx, order.id);
    const known = new Set(rows.map(({ requested }) => requested.id));
    const unknown = input.items.findIndex(({ id: itemId }, index) => !known.has(itemId) || input.items.findIndex((other) => other.id === itemId) !== index);
    if (unknown >= 0) throw fieldError(`items.${unknown}.good`, "invalid_value");

    const accepted = rows.map(({ line, requested }) => {
      const index = input.items.findIndex((given) => given.id === requested.id);
      const { good, damaged } = input.items[index] ?? { good: 0, damaged: 0 };
      if (good + damaged > requested.quantity) throw fieldError(`items.${index}.good`, "return_too_many", 409, { available: requested.quantity });
      const part = returnedPart(line, returned.get(line.id) ?? 0, good + damaged);
      return { id: requested.id, productId: line.productId, unitCost: line.unitCost, good, damaged, ...part };
    });
    if (accepted.every(({ good, damaged }) => good + damaged === 0)) throw new AppError(400, "return_empty");
    const net = accepted.reduce((sum, row) => sum + row.net, 0);
    const bonus = accepted.reduce((sum, row) => sum + row.bonus, 0);

    for (const { id: itemId, good, damaged, net: rowNet, bonus: rowBonus } of accepted) {
      await tx.update(returnItems).set({ good, damaged, net: rowNet, bonus: rowBonus }).where(eq(returnItems.id, itemId));
    }
    await tx.update(returns).set({ status: "completed", closedBy: actor.id, closedAt: new Date() }).where(eq(returns.id, item.id));
    await takeBackSold(tx, { orderId: order.id, returnId: item.id, actorId: actor.id }, accepted);
    if (net > 0) {
      await tx.insert(financeTransactions).values({ type: "return_credit", chargeDelta: -net, returnId: item.id, orderId: order.id, clientId: order.clientId, actorId: actor.id });
    }
    const taken = await recountBonuses(tx, actor, order, item.id, bonus);
    await addEvent(tx, actor, order.id, "return_completed", { return: returnNumber(item.number), amount: net, ...(bonus > 0 && { bonusBack: bonus }), ...(taken > 0 && { bonusTaken: taken }) });
    await audit(tx, actor, "return_completed", item, order, { amount: net });
    await tellOwner(tx, actor, "return_completed", item, order);
    return { id: item.id, toRefund: await noticeOverpaid(tx, actor, order) };
  });
}

/** Открытые заявки по заказу мешают убрать клиента в архив. */
export async function hasOpenReturn(tx: Db, clientId: string) {
  const [open] = await tx
    .select({ id: returns.id })
    .from(returns)
    .innerJoin(orders, eq(orders.id, returns.orderId))
    .where(and(eq(orders.clientId, clientId), ne(returns.status, "rejected"), ne(returns.status, "completed")))
    .limit(1);
  return Boolean(open);
}
