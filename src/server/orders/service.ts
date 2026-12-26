import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "../audit/service";
import { assertOffice, type Actor } from "../auth/actor";
import { bonusBalance, moveBonus } from "../bonuses/service";
import { lockClient } from "../clients/access";
import type { Db } from "../db/client";
import { financeTransactions, orderItems, orders, products, type Client, type Order } from "../db/schema";
import { closeAssignment, findCourier, handToCourier } from "../deliveries/attempts";
import { AppError, fieldError, type ErrorCode } from "../errors";
import { assertCreditLimit, balanceOf, clientDebt } from "../finance/ledger";
import { noticeOverpaid } from "../finance/notices";
import { once } from "../idempotency";
import { getSettings } from "../settings/service";
import { notify } from "../notifications/service";
import { changeReserve, shipReserved } from "../stock/levels";
import { id, money, optionalText, point, quantity, text, toColumns, toPoint } from "../validation";
import { addEvent, assertStatus, lockOrder } from "./access";
import { calculate, keptDiscount, orderNumber, percentOf } from "./calc";

const version = z.number("required").int();
const content = {
  items: z.array(z.object({ productId: id, quantity }), "required").min(1, "order_empty").max(100, "too_big"),
  discountAmount: money.default(0),
  bonusSpent: money.default(0),
  deliveryFee: money.default(0),
  paymentPlan: z.enum(["prepaid", "cash_on_delivery", "credit"], "required"),
  address: optionalText(300).default(null),
  landmark: optionalText(200).default(null),
  point,
  comment: optionalText(1000).default(null),
};
export const createOrderInput = z.object({ clientId: id, ...content });
export const updateOrderInput = z.object({ version, ...content });
/** `total` — сумма, которую человек видел перед подтверждением. */
export const confirmInput = z.object({ version, total: money });
export const packInput = z.object({ version });
export const cancelInput = z.object({ version, reason: text(3, 500) });
export const shipInput = z.object({ version, courierId: id, note: optionalText(500).default(null) });

type Content = Omit<z.infer<typeof createOrderInput>, "clientId">;
type Item = typeof orderItems.$inferSelect;

const readItems = (tx: Db, orderId: string) =>
  tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.position));

const audit = (tx: Db, actor: Actor, action: Parameters<typeof writeAudit>[1]["action"], order: Order, after: Record<string, unknown>) =>
  writeAudit(tx, { actorId: actor.id, action, entityType: "order", entityId: order.id, entityName: orderNumber(order.number), after, ip: actor.ip });

/**
 * Проверяет состав и считает суммы. Цены берутся только из каталога. В подтверждённом
 * заказе у прежних строк остаётся цена, о которой договорились с клиентом.
 */
async function price(tx: Db, actor: Actor, input: Content, agreed: Item[] = []) {
  const ids = input.items.map((item) => item.productId);
  const known = new Map((await tx.select().from(products).where(inArray(products.id, ids))).map((row) => [row.id, row]));
  const errors: Record<string, ErrorCode> = {};
  const lines = input.items.map(({ productId, quantity }, index) => {
    const product = known.get(productId);
    const before = agreed.find((item) => item.productId === productId);
    if (ids.indexOf(productId) !== index) errors[`items.${index}.productId`] = "product_repeated";
    else if (!product || (product.status !== "active" && !before)) errors[`items.${index}.productId`] = "product_unavailable";
    return {
      productId,
      quantity,
      position: index,
      sku: before?.sku ?? product?.sku ?? "",
      nameRu: before?.nameRu ?? product?.nameRu ?? "",
      nameUz: before?.nameUz ?? product?.nameUz ?? "",
      unitPrice: before?.unitPrice ?? product?.salePrice ?? 0,
    };
  });
  if (Object.keys(errors).length > 0) throw new AppError(400, "invalid_data", { fields: errors });

  const settings = await getSettings(tx);
  const itemsTotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const maxDiscount = actor.role === "admin" ? itemsTotal : percentOf(itemsTotal, settings.managerDiscountPercent);
  return { maxDiscount, maxBonus: percentOf(itemsTotal - input.discountAmount, settings.bonusSpendPercent), ...calculate(lines, input) };
}

function assertTerms(input: Content, terms: { itemsTotal: number; maxDiscount: number; maxBonus: number }, kept = 0) {
  const available = Math.max(terms.maxDiscount, Math.min(kept, terms.itemsTotal));
  if (input.discountAmount > available) throw fieldError("discountAmount", "discount_limit", 400, { available });
  if (input.bonusSpent > terms.maxBonus) throw fieldError("bonusSpent", "bonus_limit", 400, { available: Math.max(0, terms.maxBonus) });
}

async function assertBonus(tx: Db, clientId: string, needed: number, own = 0) {
  if (needed <= 0) return;
  const balance = await bonusBalance(tx, clientId, await getSettings(tx));
  if (needed > balance) throw fieldError("bonusSpent", "bonus_not_enough", 409, { available: Math.max(0, balance) + own });
}

const orderFields = ({ items: _, point, ...input }: Content, sums: { itemsTotal: number; total: number }) => ({
  ...input,
  ...toColumns(point),
  itemsTotal: sums.itemsTotal,
  total: sums.total,
});

async function saveItems(tx: Db, orderId: string, lines: Omit<typeof orderItems.$inferInsert, "orderId">[]) {
  await tx.delete(orderItems).where(eq(orderItems.orderId, orderId));
  await tx.insert(orderItems).values(lines.map((line) => ({ ...line, orderId })));
}

export async function createOrder(db: Db, actor: Actor, key: string, { clientId, ...input }: z.infer<typeof createOrderInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["order", clientId, input], async (tx) => {
    const client = await lockClient(tx, actor, clientId);
    if (client.status !== "active") throw fieldError("clientId", "client_archived");
    const sums = await price(tx, actor, input);
    assertTerms(input, sums);
    await assertBonus(tx, client.id, input.bonusSpent);
    const [order] = await tx
      .insert(orders)
      .values({ ...orderFields(input, sums), clientId: client.id, ownerId: client.ownerId, createdBy: actor.id })
      .returning();
    await saveItems(tx, order!.id, sums.lines);
    return { id: order!.id, number: orderNumber(order!.number) };
  });
}

/** До отправки состав можно менять. Вместе с ним меняются резерв, начисление и баллы. */
export async function updateOrder(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof updateOrderInput>) {
  assertOffice(actor);
  const { version: seen, ...data } = input;
  return once(db, actor, key, ["order_update", orderId, input], async (tx) => {
    const { order, client } = await lockOrder(tx, actor, orderId, seen);
    assertStatus(order, "draft", "confirmed", "packing");
    const isDraft = order.status === "draft";
    const before = await readItems(tx, order.id);
    const sums = await price(tx, actor, data, isDraft ? [] : before);
    assertTerms(data, sums, keptDiscount(order, sums.itemsTotal));
    if (!isDraft && !data.address) throw fieldError("address", "required");
    const ownBonus = isDraft ? 0 : order.bonusSpent;
    await assertBonus(tx, client.id, data.bonusSpent - ownBonus, ownBonus);

    const [updated] = await tx
      .update(orders)
      .set({ ...orderFields(data, sums), version: order.version + 1, updatedAt: new Date() })
      .where(eq(orders.id, order.id))
      .returning();
    await saveItems(tx, order.id, sums.lines);

    if (!isDraft) {
      await changeReserve(tx, { orderId: order.id, actorId: actor.id }, before, sums.lines);
      await moveCharge(tx, actor, order, "charge_adjustment", sums.total - order.total);
      const spent = data.bonusSpent - order.bonusSpent;
      if (spent !== 0) await moveBonus(tx, { clientId: client.id, orderId: order.id, type: spent > 0 ? "spend" : "restore", delta: -spent, actorId: actor.id });
      await addEvent(tx, actor, order.id, "changed", { totalBefore: order.total, totalAfter: sums.total });
      // Прежние условия остаются в силе, даже если лимит с тех пор уменьшили. Проверяется только новый долг.
      if (data.paymentPlan === "credit" && (order.paymentPlan !== "credit" || sums.total > order.total)) {
        await assertCreditLimit(tx, client, order.id, (await balanceOf(tx, order.id)).remaining);
      }
      await noticeOverpaid(tx, actor, updated!);
      if (data.discountAmount !== order.discountAmount) await audit(tx, actor, "order_discount", updated!, { discountAmount: data.discountAmount });
    }
    return { id: order.id };
  });
}

const moveCharge = async (tx: Db, actor: Actor, order: Order, type: "charge" | "charge_adjustment" | "charge_reversal", chargeDelta: number) => {
  if (chargeDelta === 0) return;
  await tx.insert(financeTransactions).values({ type, chargeDelta, orderId: order.id, clientId: order.clientId, actorId: actor.id });
};

export async function deleteDraft(db: Db, actor: Actor, orderId: string) {
  assertOffice(actor);
  return db.transaction(async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId);
    assertStatus(order, "draft");
    await tx.delete(orderItems).where(eq(orderItems.orderId, order.id));
    await tx.delete(orders).where(eq(orders.id, order.id));
  });
}

export async function confirmOrder(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof confirmInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["order_confirm", orderId, input], async (tx) => {
    const { order, client } = await lockOrder(tx, actor, orderId, input.version);
    assertStatus(order, "draft");
    if (client.status !== "active") throw new AppError(409, "client_archived");
    if (!order.address) throw new AppError(409, "order_no_address");
    const draft = { ...order, point: toPoint(order), items: await readItems(tx, order.id) };
    const sums = await price(tx, actor, draft);
    assertTerms(draft, sums, order.discountAmount);
    // Пока черновик лежал, цена в каталоге могла измениться: человек должен увидеть новую сумму.
    if (sums.total !== input.total) throw new AppError(409, "order_total_changed");
    await assertBonus(tx, client.id, order.bonusSpent);
    if (order.paymentPlan === "credit") await assertCreditLimit(tx, client, order.id, sums.total);

    await tx
      .update(orders)
      .set({ status: "confirmed", itemsTotal: sums.itemsTotal, total: sums.total, confirmedAt: new Date(), version: order.version + 1, updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    await saveItems(tx, order.id, sums.lines);
    await changeReserve(tx, { orderId: order.id, actorId: actor.id }, [], sums.lines);
    await moveCharge(tx, actor, order, "charge", sums.total);
    if (order.bonusSpent > 0) {
      await moveBonus(tx, { clientId: client.id, orderId: order.id, type: "spend", delta: -order.bonusSpent, actorId: actor.id });
    }
    await addEvent(tx, actor, order.id, "confirmed", { total: sums.total });
    await notify(tx, { type: "order_confirmed", key: `order_confirmed:${order.id}`, admins: true, except: actor.id, href: `/orders/${order.id}`, params: { number: orderNumber(order.number), client: client.fullName, amount: sums.total } });
    if (order.discountAmount > 0) await audit(tx, actor, "order_discount", order, { discountAmount: order.discountAmount });
    return { id: order.id };
  });
}

export async function packOrder(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof packInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["order_pack", orderId, input], async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId, input.version);
    assertStatus(order, "confirmed");
    await tx.update(orders).set({ status: "packing", version: order.version + 1, updatedAt: new Date() }).where(eq(orders.id, order.id));
    await addEvent(tx, actor, order.id, "packing");
    return { id: order.id };
  });
}

/** До отправки: резерв освобождается, товар снова доступен. */
export async function cancelOrder(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof cancelInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["order_cancel", orderId, input], async (tx) => {
    const { order, client } = await lockOrder(tx, actor, orderId, input.version);
    assertStatus(order, "confirmed", "packing");
    await closeAssignment(tx, actor, order);
    await changeReserve(tx, { orderId: order.id, actorId: actor.id }, await readItems(tx, order.id), []);
    return { id: order.id, toRefund: await closeCancelled(tx, actor, order, client, input.reason) };
  });
}

/**
 * Отменяет заказ, товар которого уже не обещан и не в пути. Начисление отменяется, баллы возвращаются,
 * полученные деньги становятся переплатой «к возврату». Возвращает её сумму.
 */
export async function closeCancelled(tx: Db, actor: Actor, order: Order, client: Client, reason: string) {
  await tx
    .update(orders)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason, shippedAt: null, version: order.version + 1, updatedAt: new Date() })
    .where(eq(orders.id, order.id));
  await moveCharge(tx, actor, order, "charge_reversal", -order.total);
  if (order.bonusSpent > 0) {
    await moveBonus(tx, { clientId: client.id, orderId: order.id, type: "restore", delta: order.bonusSpent, actorId: actor.id });
  }
  await addEvent(tx, actor, order.id, "cancelled", {}, reason);
  await audit(tx, actor, "order_cancelled", order, { comment: reason, total: order.total });
  return noticeOverpaid(tx, actor, order);
}

/** Перед отправкой заказ должен быть оплачен, оплачиваться курьеру или укладываться в лимит долга. */
async function assertPaymentTerms(tx: Db, order: Order, client: Client) {
  const { remaining } = await balanceOf(tx, order.id);
  if (remaining <= 0 || order.paymentPlan === "cash_on_delivery") return;
  const debt = await clientDebt(tx, client.id, order.id);
  if (order.paymentPlan === "credit" && debt + remaining <= client.creditLimit) return;
  const code = order.paymentPlan === "credit" ? "order_over_limit" : "order_not_paid";
  throw new AppError(409, code, { values: { amount: remaining, limit: client.creditLimit, debt } });
}

export async function shipOrder(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof shipInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["order_ship", orderId, input], async (tx) => {
    const courier = await findCourier(tx, input.courierId);
    const { order, client } = await lockOrder(tx, actor, orderId, input.version);
    assertStatus(order, "packing");
    await assertPaymentTerms(tx, order, client);

    const items = await readItems(tx, order.id);
    const costs = await shipReserved(tx, { orderId: order.id, actorId: actor.id }, items);
    for (const item of items) {
      await tx.update(orderItems).set({ unitCost: costs.get(item.productId) }).where(eq(orderItems.id, item.id));
    }
    await handToCourier(tx, actor, order, courier.id, input.note);
    await tx.update(orders).set({ status: "shipping", shippedAt: new Date(), version: order.version + 1, updatedAt: new Date() }).where(eq(orders.id, order.id));
    await addEvent(tx, actor, order.id, "shipped", { courier: courier.fullName });
    return { id: order.id };
  });
}
