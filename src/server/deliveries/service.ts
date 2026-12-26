import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { assertOffice, type Actor } from "../auth/actor";
import { accrueIfDue } from "../bonuses/service";
import { today } from "../dates";
import type { Db } from "../db/client";
import { clients, deliveries, deliveryPhotos, financeTransactions, orderEvents, orderItems, orders } from "../db/schema";
import { AppError, fieldError } from "../errors";
import { balanceOf, clientDebt } from "../finance/ledger";
import { once } from "../idempotency";
import { notify, settleNotices } from "../notifications/service";
import { addEvent, assertStatus, lockOrder } from "../orders/access";
import { orderNumber } from "../orders/calc";
import { closeCancelled } from "../orders/service";
import { sellShipped, takeBackShipped } from "../stock/levels";
import { day, id, money, optionalText, text } from "../validation";
import { assertCanFinish, lockDelivery } from "./access";
import { findCourier, nextAttempt, noticeCourier } from "./attempts";

const time = z.preprocess((value) => (value === "" ? null : value), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time_invalid").nullable()).default(null);
const plan = { courierId: id, plannedOn: day, plannedFrom: time, plannedTo: time, note: optionalText(500).default(null) };
export const assignInput = z.object({ orderId: id, ...plan });
export const changeInput = z.object(plan);
export const failInput = z
  .object({ reason: z.enum(["no_answer", "refused", "wrong_address", "no_money", "other"], "required"), comment: optionalText(500).default(null) })
  .refine((input) => input.reason !== "other" || input.comment, { path: ["comment"], message: "required" });
/** Товар привезли обратно: везти ещё раз или отменить заказ. */
export const acceptInput = z.discriminatedUnion("next", [z.object({ next: z.literal("retry") }), z.object({ next: z.literal("cancel"), reason: text(3, 500) })], "required");
export const completeInput = z
  .object({
    recipientType: z.enum(["client", "other"], "required"),
    recipientName: optionalText(100).default(null),
    received: money.default(0),
    method: z.enum(["cash", "card_terminal"], "invalid_value").default("cash"),
    comment: optionalText(500).default(null),
  })
  .refine((input) => input.recipientType === "client" || input.recipientName, { path: ["recipientName"], message: "required" });

type Plan = Omit<z.infer<typeof assignInput>, "orderId">;

/** Прежний день можно оставить, даже если он прошёл: иначе в просроченной доставке нельзя было бы сменить курьера. */
function toPlan({ note, ...input }: Plan, before?: string) {
  if (input.plannedOn < today() && input.plannedOn !== before) throw fieldError("plannedOn", "date_past");
  if (input.plannedFrom && input.plannedTo && input.plannedTo <= input.plannedFrom) throw fieldError("plannedTo", "time_order");
  return { ...input, courierNote: note };
}

const planEvent = (courier: { fullName: string }, input: Plan) => ({ courier: courier.fullName, day: input.plannedOn, from: input.plannedFrom, to: input.plannedTo });

export async function assignDelivery(db: Db, actor: Actor, key: string, { orderId, ...input }: z.infer<typeof assignInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["delivery_assign", orderId, input], async (tx) => {
    const courier = await findCourier(tx, input.courierId);
    const { order } = await lockOrder(tx, actor, orderId);
    assertStatus(order, "confirmed", "packing");
    const [open] = await tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.orderId, order.id), eq(deliveries.status, "assigned")));
    if (open) throw new AppError(409, "delivery_exists");
    const [created] = await tx
      .insert(deliveries)
      .values({ ...toPlan(input), orderId: order.id, attempt: await nextAttempt(tx, order.id), status: "assigned" })
      .returning();
    await addEvent(tx, actor, order.id, "delivery_assigned", planEvent(courier, input));
    await noticeCourier(tx, actor, "delivery_assigned", order, created!);
    return { id: created!.id };
  });
}

export async function changeDelivery(db: Db, actor: Actor, deliveryId: string, key: string, input: z.infer<typeof changeInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["delivery_change", deliveryId, input], async (tx) => {
    const courier = await findCourier(tx, input.courierId);
    const { delivery, order } = await lockDelivery(tx, actor, deliveryId, "assigned");
    const changed = toPlan(input, delivery.plannedOn);
    await tx.update(deliveries).set(changed).where(eq(deliveries.id, delivery.id));
    await addEvent(tx, actor, delivery.orderId, "delivery_assigned", planEvent(courier, input));
    const isSame = delivery.courierId === courier.id;
    if (!isSame) await noticeCourier(tx, actor, "delivery_unassigned", order, delivery);
    await noticeCourier(tx, actor, isSame ? "delivery_changed" : "delivery_assigned", order, { ...delivery, ...changed });
    return { id: delivery.id };
  });
}

/** Только до передачи товара курьеру. */
export async function cancelDelivery(db: Db, actor: Actor, deliveryId: string) {
  assertOffice(actor);
  await db.transaction(async (tx) => {
    const { delivery, order } = await lockDelivery(tx, actor, deliveryId, "assigned");
    await noticeCourier(tx, actor, "delivery_unassigned", order, delivery);
    await tx.update(deliveries).set({ status: "cancelled", finishedAt: new Date() }).where(eq(deliveries.id, delivery.id));
    await addEvent(tx, actor, delivery.orderId, "delivery_unassigned");
  });
}

/** Клиент получил заказ. Товар становится проданным, записываются деньги, которые взял курьер, и начисляются баллы. */
export async function completeDelivery(db: Db, actor: Actor, deliveryId: string, key: string, input: z.infer<typeof completeInput>) {
  assertCanFinish(actor);
  return once(db, actor, key, ["delivery_complete", deliveryId, input], async (tx) => {
    const { delivery, order, client } = await lockDelivery(tx, actor, deliveryId, "in_transit");
    if (input.recipientType === "other") {
      const [photo] = await tx.select({ id: deliveryPhotos.id }).from(deliveryPhotos).where(eq(deliveryPhotos.deliveryId, delivery.id)).limit(1);
      if (!photo) throw fieldError("photo", "photo_required");
    }

    const { remaining } = await balanceOf(tx, order.id);
    const toCollect = order.paymentPlan === "cash_on_delivery" ? Math.max(0, remaining) : 0;
    if (input.received > toCollect) throw fieldError("received", "payment_too_big", 409, { available: toCollect });
    const missing = toCollect - input.received;
    if (missing > 0) {
      const debt = await clientDebt(tx, client.id, order.id);
      if (debt + missing > client.creditLimit) {
        // Долги и лимит клиента курьеру не показываем: он только узнаёт, что нужен менеджер.
        if (actor.role !== "admin") throw fieldError("received", "received_ask_manager", 409, { amount: missing });
        throw fieldError("received", "received_too_small", 409, { amount: missing, limit: client.creditLimit });
      }
    }
    if (input.received > 0) {
      await tx.insert(financeTransactions).values({
        type: "payment",
        paidDelta: input.received,
        method: input.method,
        cashHolderId: input.method === "cash" ? delivery.courierId : null,
        orderId: order.id,
        clientId: client.id,
        actorId: actor.id,
      });
      await addEvent(tx, actor, order.id, "payment", { amount: input.received, method: input.method });
    }
    const now = new Date();
    const recipientName = input.recipientType === "other" ? input.recipientName : null;
    await tx
      .update(deliveries)
      .set({ status: "delivered", finishedAt: now, recipientType: input.recipientType, recipientName, proofComment: input.comment })
      .where(eq(deliveries.id, delivery.id));
    const [delivered] = await tx
      .update(orders)
      .set({ status: "delivered", deliveredAt: now, version: order.version + 1, updatedAt: now })
      .where(eq(orders.id, order.id))
      .returning();
    const goods = await tx.select({ productId: orderItems.productId }).from(orderItems).where(eq(orderItems.orderId, order.id));
    await sellShipped(tx, { orderId: order.id, actorId: actor.id }, goods.map((item) => item.productId));
    const accrued = await accrueIfDue(tx, actor, delivered!);
    await addEvent(tx, actor, order.id, "delivered", { recipient: recipientName, ...(accrued > 0 && { bonus: accrued }) }, input.comment);
    await notify(tx, { type: "order_delivered", key: `order_delivered:${order.id}`, employees: [order.ownerId], except: actor.id, href: `/orders/${order.id}`, params: { number: orderNumber(order.number), client: client.fullName } });
    // Баллы клиента курьеру не показываем.
    return actor.role === "admin" ? { id: order.id, bonus: accrued } : { id: delivery.id };
  });
}

/** Клиент не получил заказ. Товар остаётся у курьера, пока его не примут обратно. */
export async function failDelivery(db: Db, actor: Actor, deliveryId: string, key: string, input: z.infer<typeof failInput>) {
  assertCanFinish(actor);
  return once(db, actor, key, ["delivery_fail", deliveryId, input], async (tx) => {
    const { delivery, order, client } = await lockDelivery(tx, actor, deliveryId, "in_transit");
    await tx
      .update(deliveries)
      .set({ status: "failed", finishedAt: new Date(), failReason: input.reason, failComment: input.comment })
      .where(eq(deliveries.id, delivery.id));
    await addEvent(tx, actor, delivery.orderId, "delivery_failed", { failReason: input.reason }, input.comment);
    await notify(tx, {
      type: "delivery_failed",
      key: `delivery_failed:${delivery.id}`,
      admins: true,
      employees: [order.ownerId],
      except: actor.id,
      href: `/orders/${order.id}`,
      params: { number: orderNumber(order.number), client: client.fullName },
    });
    return { id: delivery.id };
  });
}

/**
 * Курьер привёз товар обратно: он снова доступен на складе. Дальше заказ либо снова резервирует
 * его и ждёт новой отправки, либо отменяется.
 */
export async function acceptReturn(db: Db, actor: Actor, deliveryId: string, key: string, input: z.infer<typeof acceptInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["delivery_return", deliveryId, input], async (tx) => {
    const { delivery, order, client } = await lockDelivery(tx, actor, deliveryId, "failed");
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.position));
    await takeBackShipped(tx, { orderId: order.id, actorId: actor.id }, items, input.next === "retry");
    // Продажи не было: себестоимость и день отправки запишет следующая попытка.
    await tx.update(orderItems).set({ unitCost: null }).where(eq(orderItems.orderId, order.id));
    await tx.update(deliveries).set({ status: "returned" }).where(eq(deliveries.id, delivery.id));
    await addEvent(tx, actor, order.id, "delivery_returned");
    await settleNotices(tx, `delivery_failed:${delivery.id}`);
    if (input.next === "cancel") return { id: order.id, toRefund: await closeCancelled(tx, actor, order, client, input.reason) };
    await tx
      .update(orders)
      .set({ status: "packing", shippedAt: null, version: order.version + 1, updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    return { id: order.id };
  });
}

/** Передаёт ещё не начатые доставки другому курьеру. Начатые остаются: товар физически у прежнего. */
export async function transferAssigned(tx: Db, actor: Actor, fromId: string, toId: string | undefined, field: string) {
  const own = and(eq(deliveries.courierId, fromId), eq(deliveries.status, "assigned"));
  const found = await tx.select({ orderId: orders.id, number: orders.number, clientId: orders.clientId }).from(deliveries).innerJoin(orders, eq(orders.id, deliveries.orderId)).where(own);
  if (found.length === 0) return;
  if (!toId) throw fieldError(field, "courier_has_deliveries", 409);
  if (toId === fromId) throw fieldError(field, "owner_same");
  const courier = await findCourier(tx, toId, field);
  // Общий порядок блокировок: клиенты, затем заказы. Иначе передача и отправка заказа ждали бы друг друга.
  await tx.select({ id: clients.id }).from(clients).where(inArray(clients.id, found.map((row) => row.clientId))).orderBy(asc(clients.id)).for("update");
  await tx.select({ id: orders.id }).from(orders).where(inArray(orders.id, found.map((row) => row.orderId))).orderBy(asc(orders.id)).for("update");
  const moved = await tx.update(deliveries).set({ courierId: courier.id }).where(own).returning();
  if (moved.length === 0) return;
  for (const row of moved) await noticeCourier(tx, actor, "delivery_assigned", found.find((order) => order.orderId === row.orderId)!, row);
  await tx.insert(orderEvents).values(
    moved.map((row) => ({
      orderId: row.orderId,
      type: "delivery_assigned" as const,
      data: { courier: courier.fullName, day: row.plannedOn, from: row.plannedFrom, to: row.plannedTo },
      actorId: actor.id,
    })),
  );
}
