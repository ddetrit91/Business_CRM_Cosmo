import { and, desc, eq, gt, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { withoutHash } from "../auth/service";
import type { Db } from "../db/client";
import { clients, employees, financeTransactions, onlinePayments, orders, providerEvents, refunds } from "../db/schema";
import { AppError, fieldError, logError, notFound } from "../errors";
import { balanceOf, orderBalances, remainingOf } from "../finance/ledger";
import { cancelRefund, recordPayment, recordRefund, refundable } from "../finance/service";
import { once, releaseKey } from "../idempotency";
import { notify } from "../notifications/service";
import { addEvent, assertStatus, lockOrder } from "../orders/access";
import { orderNumber } from "../orders/calc";
import { isId, money, optionalText } from "../validation";
import { isOnlineEnabled, paymentProvider, requireProvider, type LinkState, type PaymentProvider, type ProviderEvent, type RefundState } from "./provider";

export const linkInput = z.object({ amount: money.min(1, "amount_min") });
export const onlineRefundInput = z.object({ amount: money.min(1, "amount_min"), comment: optionalText(500).default(null) });

type OnlinePayment = typeof onlinePayments.$inferSelect;
type Refund = typeof refunds.$inferSelect;

const OPEN = ["creating", "active", "processing"] as const;
const LINKS_PER_HOUR = 10;
/** Запрос к платёжной системе длится секунды. Если ответа нет дольше, он потерялся. */
const LOST_AFTER = 10 * 60_000;

/**
 * Запись о ссылке создаётся до обращения к платёжной системе, а сам запрос идёт вне транзакции:
 * пока ждём чужой сервер, заказ не заблокирован.
 */
export async function createLink(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof linkInput>) {
  assertOffice(actor);
  const provider = requireProvider();
  const { id } = await once(db, actor, key, ["payment_link", orderId, input], async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId);
    assertStatus(order, "confirmed", "packing", "shipping", "delivered");
    const { remaining } = await balanceOf(tx, order.id);
    if (input.amount > remaining) throw fieldError("amount", "payment_too_big", 409, { available: Math.max(0, remaining) });
    const recent = await tx
      .select({ status: onlinePayments.status, createdAt: onlinePayments.createdAt })
      .from(onlinePayments)
      .where(and(eq(onlinePayments.orderId, order.id), or(inArray(onlinePayments.status, [...OPEN]), gt(onlinePayments.createdAt, new Date(Date.now() - 60 * 60_000)))));
    if (recent.some((row) => (OPEN as readonly string[]).includes(row.status))) throw new AppError(409, "online_link_exists");
    if (recent.length >= LINKS_PER_HOUR) throw new AppError(429, "online_too_often");
    const [created] = await tx.insert(onlinePayments).values({ orderId: order.id, amount: input.amount, createdBy: actor.id }).returning({ id: onlinePayments.id });
    return { id: created!.id };
  });

  const [row] = await db
    .select({ payment: onlinePayments, number: orders.number, language: clients.language })
    .from(onlinePayments)
    .innerJoin(orders, eq(orders.id, onlinePayments.orderId))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .where(eq(onlinePayments.id, id));
  if (row!.payment.status === "failed") throw new AppError(502, "online_unavailable");
  if (row!.payment.status !== "creating") return toLinkView(row!.payment);
  try {
    const link = await provider.createLink({ paymentId: id, orderNumber: orderNumber(row!.number), amount: row!.payment.amount, language: row!.language === "ru" ? "ru" : "uz-Cyrl" });
    await db.transaction(async (tx) => {
      await addEvent(tx, actor, row!.payment.orderId, "online_link", { amount: row!.payment.amount });
      await tx
        .update(onlinePayments)
        .set({ status: "active", externalId: link.externalId, url: link.url, expiresAt: link.expiresAt, updatedAt: new Date() })
        .where(and(eq(onlinePayments.id, id), eq(onlinePayments.status, "creating")));
    });
    // Пока ждали ответа, заказ могли оплатить наличными или отменить.
    await closeExtraLinks(db);
    return toLinkView(await reread(db, id));
  } catch (error) {
    await db.update(onlinePayments).set({ status: "failed", problem: "not_created", updatedAt: new Date() }).where(and(eq(onlinePayments.id, id), eq(onlinePayments.status, "creating")));
    await releaseKey(db, actor, key);
    throw error;
  }
}

/** Закрыть ссылку или узнать, оплачена ли она, может тот, кто ведёт заказ. */
export async function closeLink(db: Db, actor: Actor, paymentId: string) {
  const payment = await findOwn(db, actor, paymentId);
  if (payment.externalId) await close(db, requireProvider(), payment);
  return toLinkView(await reread(db, payment.id));
}

export async function refreshLink(db: Db, actor: Actor, paymentId: string) {
  const payment = await findOwn(db, actor, paymentId);
  if (payment.externalId) {
    const state = await requireProvider().readLink(payment.externalId);
    await db.transaction((tx) => applyLink(tx, payment.id, state));
  }
  return toLinkView(await reread(db, payment.id));
}

/**
 * Клиент вернулся со страницы оплаты. Сам переход ничего не доказывает, поэтому состояние спрашиваем у платёжной системы.
 * Возвращает запись об оплате, если деньги получены.
 */
export async function settleReturned(db: Db, paymentId: string) {
  const payment = await reread(db, paymentId);
  if (!payment?.externalId) return null;
  if (payment.status !== "succeeded") {
    const state = await requireProvider().readLink(payment.externalId);
    await db.transaction((tx) => applyLink(tx, payment.id, state));
  }
  const [entry] = await db.select({ id: financeTransactions.id }).from(financeTransactions).where(eq(financeTransactions.externalId, payment.externalId));
  return entry?.id ?? null;
}

const reread = async (db: Db, id: string) => (await db.select().from(onlinePayments).where(eq(onlinePayments.id, id)))[0]!;

async function findOwn(db: Db, actor: Actor, paymentId: string) {
  assertOffice(actor);
  const [found] = isId(paymentId)
    ? await db
        .select({ payment: onlinePayments })
        .from(onlinePayments)
        .innerJoin(orders, eq(orders.id, onlinePayments.orderId))
        .where(and(eq(onlinePayments.id, paymentId), actor.role === "admin" ? undefined : eq(orders.ownerId, actor.id)))
    : [];
  if (!found) throw notFound();
  return found.payment;
}

async function close(db: Db, provider: PaymentProvider, payment: OnlinePayment) {
  const state = await provider.closeLink(payment.externalId!);
  await db.transaction((tx) => applyLink(tx, payment.id, state, "closed"));
}

/** Заказ оплатили иначе, уменьшили или отменили: платить по прежней ссылке больше не нужно. Сбой не мешает самому действию. */
export async function closeExtraLinks(db: Db) {
  try {
    const provider = paymentProvider();
    if (!provider) return;
    const balances = orderBalances(db);
    const extra = await db
      .select({ payment: onlinePayments })
      .from(onlinePayments)
      .innerJoin(orders, eq(orders.id, onlinePayments.orderId))
      .leftJoin(balances, eq(balances.orderId, orders.id))
      .where(and(eq(onlinePayments.status, "active"), isNotNull(onlinePayments.externalId), sql`${remainingOf(balances)} < ${onlinePayments.amount}`));
    // Сбой на одной ссылке не должен оставить открытыми остальные.
    for (const { payment } of extra) await close(db, provider, payment).catch((error: unknown) => logError("payments/close", error));
  } catch (error) {
    logError("payments/close", error);
  }
}

/** Автор записей, которые появляются по сообщению платёжной системы, — тот, кто создал ссылку или возврат. */
async function lockForSystem(tx: Db, employeeId: string, orderId: string) {
  const [author] = await tx.select().from(employees).where(eq(employees.id, employeeId));
  const actor: Actor = { ...withoutHash(author!), ip: null, isSystem: true };
  // Заказ с тех пор могли передать другому сотруднику, а деньги записать всё равно нужно.
  const { order } = await lockOrder(tx, { ...actor, role: "admin" }, orderId);
  return { actor, order };
}

/** Приводит ссылку к состоянию платёжной системы. Повтор и любой порядок сообщений дают один результат. */
async function applyLink(tx: Db, paymentId: string, state: LinkState, whenExpired: "expired" | "closed" = "expired") {
  const [found] = isId(paymentId) ? await tx.select().from(onlinePayments).where(eq(onlinePayments.id, paymentId)) : [];
  if (!found) return;
  const { actor, order } = await lockForSystem(tx, found.createdBy, found.orderId);
  const [payment] = await tx.select().from(onlinePayments).where(eq(onlinePayments.id, found.id)).for("update");
  if (!payment || payment.status === "succeeded") return;
  // Чужая страница оплаты с нашим номером: этой ссылки CRM не создавала.
  if (payment.externalId && payment.externalId !== state.externalId) return;
  const set = (change: Partial<OnlinePayment>) => tx.update(onlinePayments).set({ ...change, externalId: state.externalId, updatedAt: new Date() }).where(eq(onlinePayments.id, payment.id));

  // Деньги уже списаны с карты, поэтому записываются и для закрытой ссылки, и для отменённого заказа.
  if (state.status === "paid") {
    await set({ status: "succeeded", amount: state.amount, paymentRef: state.paymentRef, problem: null });
    await recordPayment(tx, actor, order, { amount: state.amount, method: "online", comment: null, externalId: state.externalId });
    await notify(tx, { type: "online_paid", key: `online_paid:${payment.id}`, admins: true, employees: [order.ownerId], href: `/orders/${order.id}`, params: { number: orderNumber(order.number), amount: state.amount } });
    return;
  }
  if (!(OPEN as readonly string[]).includes(payment.status)) return;
  if (state.status === "processing") await set({ status: "processing" });
  if (state.status === "expired") await set({ status: whenExpired });
  if (state.status === "failed") {
    await set({ status: "failed" });
    await tellFailed(tx, actor, payment, order.ownerId, order.number);
  }
}

async function tellFailed(tx: Db, actor: Actor, payment: OnlinePayment, ownerId: string, number: number) {
  await addEvent(tx, actor, payment.orderId, "online_failed", { amount: payment.amount });
  await notify(tx, { type: "online_failed", employees: [ownerId], href: `/orders/${payment.orderId}`, params: { number: orderNumber(number), amount: payment.amount } });
}

/** Карту отклонили, но страница оплаты ещё открыта: клиент может попробовать снова. */
async function applyAttempt(tx: Db, paymentId: string, problem: string) {
  if (!isId(paymentId)) return;
  await tx.update(onlinePayments).set({ problem, updatedAt: new Date() }).where(and(eq(onlinePayments.id, paymentId), inArray(onlinePayments.status, [...OPEN])));
}

/** Возврат на карту. Деньги считаются возвращёнными, когда это подтвердила платёжная система. */
export async function refundOnline(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof onlineRefundInput>) {
  assertAdmin(actor);
  const provider = requireProvider();
  const { id } = await once(db, actor, key, ["online_refund", orderId, input], async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId);
    const payments = await paidOnline(tx, order.id);
    const largest = Math.max(0, ...payments.map((row) => row.left));
    const available = Math.min(await refundable(tx, order.id), largest);
    // Деньги возвращаются на ту карту, с которой пришли, и не больше самого платежа.
    const source = payments.find((row) => row.left >= input.amount);
    if (input.amount > available || !source) throw fieldError("amount", "refund_too_big", 409, { available });
    const [created] = await tx.insert(refunds).values({ onlinePaymentId: source.id, orderId: order.id, amount: input.amount, comment: input.comment, createdBy: actor.id }).returning({ id: refunds.id });
    return { id: created!.id };
  });
  const refund = await findRefund(db, id);
  // Ответ мог потеряться. Возврат остаётся ожидающим, раз в час система узнаёт его судьбу.
  if (refund.status === "pending" && !refund.externalId) await sendRefund(db, provider, refund);
  const { status } = await findRefund(db, id);
  return { id, status };
}

const findRefund = async (db: Db, id: string) => (await db.select().from(refunds).where(eq(refunds.id, id)))[0]!;

async function sendRefund(db: Db, provider: PaymentProvider, refund: Refund) {
  const [payment] = await db.select({ paymentRef: onlinePayments.paymentRef }).from(onlinePayments).where(eq(onlinePayments.id, refund.onlinePaymentId));
  const request = { refundId: refund.id, paymentRef: payment!.paymentRef!, amount: refund.amount };
  try {
    const state = (refund.createdAt.getTime() < Date.now() - LOST_AFTER && (await provider.findRefund(request))) || (await provider.refund(request));
    await db.transaction((tx) => applyRefund(tx, refund.id, state));
  } catch (error) {
    logError("payments/refund", error);
  }
}

async function applyRefund(tx: Db, refundId: string, state: RefundState) {
  const [found] = isId(refundId) ? await tx.select().from(refunds).where(eq(refunds.id, refundId)) : [];
  if (!found) return;
  const { actor, order } = await lockForSystem(tx, found.createdBy, found.orderId);
  const [refund] = await tx.select().from(refunds).where(eq(refunds.id, found.id)).for("update");
  // После успеха банк ещё может вернуть деньги обратно. Других переходов из конечного состояния нет.
  const isUndone = refund?.status === "succeeded" && state.status === "failed";
  if (!refund || (refund.status !== "pending" && !isUndone)) return;
  if (isUndone && refund.externalId) await cancelRefund(tx, actor, order, refund.externalId);
  await tx.update(refunds).set({ status: state.status, externalId: state.externalId ?? refund.externalId, problem: state.problem, updatedAt: new Date() }).where(eq(refunds.id, refund.id));
  if (state.status === "succeeded") {
    await recordRefund(tx, actor, order, { amount: refund.amount, method: "online", comment: refund.comment, externalId: state.externalId ?? undefined });
  }
  if (state.status === "failed") {
    await addEvent(tx, actor, order.id, "online_refund_failed", { amount: refund.amount });
    await notify(tx, { type: "online_refund_failed", key: `online_refund_failed:${refund.id}`, admins: true, href: `/orders/${order.id}`, params: { number: orderNumber(order.number), amount: refund.amount } });
  }
}

/** Деньги вернули в кабинете платёжной системы или клиент оспорил платёж. Сама CRM учёт не меняет: решает человек. */
async function tellOutside(tx: Db, paymentRef: string, amount: number) {
  const [found] = await tx.select({ orderId: orders.id, number: orders.number }).from(onlinePayments).innerJoin(orders, eq(orders.id, onlinePayments.orderId)).where(eq(onlinePayments.paymentRef, paymentRef));
  if (found) await notify(tx, { type: "online_outside", admins: true, href: `/orders/${found.orderId}`, params: { number: orderNumber(found.number), amount } });
}

/** Сообщение платёжной системы. Номер сообщения и его последствия записываются вместе, поэтому после сбоя оно придёт снова. */
export async function handleEvent(db: Db, event: ProviderEvent) {
  await db.transaction(async (tx) => {
    const [isNew] = await tx.insert(providerEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: providerEvents.id });
    if (!isNew) return;
    if (event.about === "link") await applyLink(tx, event.paymentId, event.state);
    if (event.about === "attempt") await applyAttempt(tx, event.paymentId, event.problem);
    if (event.about === "outside") await tellOutside(tx, event.paymentRef, event.amount);
    if (event.about === "refund") await applyRefund(tx, event.refundId, event.state);
  });
  await closeExtraLinks(db);
}

/** Раз в час: сообщение могло не дойти, а страница оплаты — закрыться без него. */
export async function reconcilePayments(db: Db) {
  const provider = paymentProvider();
  if (!provider) return;
  const lost = new Date(Date.now() - LOST_AFTER);
  await db
    .update(onlinePayments)
    .set({ status: "failed", problem: "not_created", updatedAt: new Date() })
    .where(and(eq(onlinePayments.status, "creating"), lt(onlinePayments.createdAt, lost)));
  const links = await db.select().from(onlinePayments).where(and(inArray(onlinePayments.status, ["active", "processing"]), isNotNull(onlinePayments.externalId)));
  for (const { id, externalId } of links) {
    try {
      const state = await provider.readLink(externalId!);
      await db.transaction((tx) => applyLink(tx, id, state));
    } catch (error) {
      logError("payments/reconcile", error);
    }
  }
  const waiting = await db.select().from(refunds).where(and(eq(refunds.status, "pending"), lt(refunds.createdAt, lost)));
  for (const refund of waiting) await sendRefund(db, provider, refund);
  await closeExtraLinks(db);
}

/** Успешные онлайн-платежи по заказу и сколько по каждому ещё можно вернуть на карту. */
async function paidOnline(tx: Db, orderId: string) {
  const returned = sql<number>`coalesce(sum(${refunds.amount}) filter (where ${refunds.status} <> 'failed'), 0)`;
  return tx
    .select({ id: onlinePayments.id, left: sql<number>`${onlinePayments.amount} - ${returned}`.mapWith(Number) })
    .from(onlinePayments)
    .leftJoin(refunds, eq(refunds.onlinePaymentId, onlinePayments.id))
    .where(and(eq(onlinePayments.orderId, orderId), eq(onlinePayments.status, "succeeded")))
    .groupBy(onlinePayments.id)
    .orderBy(onlinePayments.createdAt);
}

const toLinkView = ({ id, amount, status, url, expiresAt, problem, createdAt }: OnlinePayment) => ({ id, amount, status, url: status === "active" ? url : null, expiresAt, problem, createdAt });

/** Для карточки заказа: ссылки, возвраты на карту и что с ними можно сделать. */
export async function orderOnline(db: Db, orderId: string) {
  const [links, returned, payments, left] = await Promise.all([
    db.select().from(onlinePayments).where(eq(onlinePayments.orderId, orderId)).orderBy(desc(onlinePayments.createdAt)),
    db.select({ id: refunds.id, amount: refunds.amount, status: refunds.status, createdAt: refunds.createdAt }).from(refunds).where(eq(refunds.orderId, orderId)).orderBy(desc(refunds.createdAt)),
    paidOnline(db, orderId),
    refundable(db, orderId),
  ]);
  return {
    isEnabled: isOnlineEnabled(),
    links: links.filter((link) => link.status !== "succeeded").map(toLinkView),
    refunds: returned.filter((refund) => refund.status !== "succeeded"),
    /** Сколько можно вернуть сейчас всего и сколько из этого — на карту. */
    refundable: left,
    refundableOnline: Math.min(left, Math.max(0, ...payments.map((row) => row.left))),
  };
}
export type OrderOnline = Awaited<ReturnType<typeof orderOnline>>;
