import { and, asc, count, desc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { writeAudit } from "../audit/service";
import { optionalRange, withinOptional } from "../analytics/period";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { accrueIfDue } from "../bonuses/service";
import { findVisibleClient } from "../clients/access";
import type { Db } from "../db/client";
import { alphabetical, contains, PAGE_SIZE, pageCount } from "../db/query";
import { cashHandovers, clients, employees, financeTransactions, orders, refunds, type Order } from "../db/schema";
import { AppError, fieldError, notFound } from "../errors";
import { once } from "../idempotency";
import { addEvent, assertStatus, lockOrder } from "../orders/access";
import { orderNumber } from "../orders/calc";
import { getSettings } from "../settings/service";
import { id, isId, money, optionalText, page, search, text } from "../validation";
import { notify } from "../notifications/service";
import { balanceOf, courierCash, isOwed, orderBalances, remainingOf } from "./ledger";
import { noticeOverpaid } from "./notices";

const amount = money.min(1, "amount_min");
export const paymentInput = z.object({
  amount,
  method: z.enum(["cash", "card_terminal", "bank_transfer"], "required"),
  comment: optionalText(500).default(null),
});
export const refundInput = z.object({
  amount,
  method: z.enum(["cash", "bank_transfer", "online"], "required"),
  comment: optionalText(500).default(null),
});
export const reverseInput = z.object({ comment: text(3, 500) });
export const handoverInput = z.object({ courierId: id, amount, comment: optionalText(500).default(null) });

export async function addPayment(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof paymentInput>) {
  assertOffice(actor);
  return once(db, actor, key, ["payment", orderId, input], async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId);
    assertStatus(order, "confirmed", "packing", "shipping", "delivered");
    const { remaining } = await balanceOf(tx, order.id);
    if (input.amount > remaining) throw fieldError("amount", "payment_too_big", 409, { available: Math.max(0, remaining) });
    const bonus = await recordPayment(tx, actor, order, input);
    return { remaining: remaining - input.amount, bonus };
  });
}

type Money = { amount: number; method: "cash" | "card_terminal" | "bank_transfer" | "online"; comment: string | null; externalId?: string };

/** Общая запись об оплате: и принятой сотрудником, и подтверждённой платёжной системой. Возвращает начисленные баллы. */
export async function recordPayment(tx: Db, actor: Actor, order: Order, { amount: paid, method, comment, externalId }: Money) {
  await tx.insert(financeTransactions).values({ type: "payment", paidDelta: paid, method, comment, externalId, orderId: order.id, clientId: order.clientId, actorId: actor.id });
  const bonus = await accrueIfDue(tx, actor, order);
  await addEvent(tx, actor, order.id, "payment", { amount: paid, method, ...(bonus > 0 && { bonus }) }, comment);
  await noticeOverpaid(tx, actor, order);
  return bonus;
}

/** Общая запись о возврате денег клиенту. */
export async function recordRefund(tx: Db, actor: Actor, order: Order, { amount: returned, method, comment, externalId }: Money) {
  await tx.insert(financeTransactions).values({ type: "refund", paidDelta: -returned, method, comment, externalId, orderId: order.id, clientId: order.clientId, actorId: actor.id });
  await addEvent(tx, actor, order.id, "refund", { amount: returned, method }, comment);
  await writeAudit(tx, {
    actorId: actor.id,
    action: "money_refunded",
    entityType: "order",
    entityId: order.id,
    entityName: orderNumber(order.number),
    after: { amount: returned, ...(comment && { comment }) },
    ip: actor.ip,
  });
  await noticeOverpaid(tx, actor, order);
  await notify(tx, { type: "money_refunded", employees: [order.ownerId], except: actor.isSystem ? undefined : actor.id, href: `/orders/${order.id}`, params: { number: orderNumber(order.number), amount: returned } });
}

/** Банк отклонил возврат, который уже был подтверждён: деньги снова у компании. */
export async function cancelRefund(tx: Db, actor: Actor, order: Order, externalId: string) {
  const [source] = await tx.select().from(financeTransactions).where(eq(financeTransactions.externalId, externalId));
  if (!source) return;
  await tx.insert(financeTransactions).values({ type: "correction", paidDelta: -source.paidDelta, method: source.method, relatedId: source.id, orderId: order.id, clientId: order.clientId, actorId: actor.id });
  await addEvent(tx, actor, order.id, "correction", { amount: -source.paidDelta });
  await noticeOverpaid(tx, actor, order);
}

/** Переплата без денег, которые уже возвращаются через платёжную систему. */
export async function refundable(tx: Db, orderId: string) {
  const [[row], { remaining }] = await Promise.all([
    tx.select({ value: sql<number>`coalesce(sum(${refunds.amount}), 0)`.mapWith(Number) }).from(refunds).where(and(eq(refunds.orderId, orderId), eq(refunds.status, "pending"))),
    balanceOf(tx, orderId),
  ]);
  return Math.max(0, -remaining - (row?.value ?? 0));
}

/** Возврат денег клиенту. Вернуть можно только переплату: после отмены или уменьшения заказа. */
export async function addRefund(db: Db, actor: Actor, orderId: string, key: string, input: z.infer<typeof refundInput> & { method: "cash" | "bank_transfer" }) {
  assertAdmin(actor);
  return once(db, actor, key, ["refund", orderId, input], async (tx) => {
    const { order } = await lockOrder(tx, actor, orderId);
    const overpaid = await refundable(tx, order.id);
    if (input.amount > overpaid) throw fieldError("amount", "refund_too_big", 409, { available: overpaid });
    await recordRefund(tx, actor, order, input);
    return { overpaid: overpaid - input.amount };
  });
}

/** Ошибочная оплата или возврат исправляется обратной записью. Исходная остаётся в истории. */
export async function reverseTransaction(db: Db, actor: Actor, transactionId: string, key: string, input: z.infer<typeof reverseInput>) {
  assertAdmin(actor);
  return once(db, actor, key, ["reverse", transactionId, input], async (tx) => {
    const [source] = isId(transactionId) ? await tx.select().from(financeTransactions).where(eq(financeTransactions.id, transactionId)) : [];
    if (!source || !["payment", "refund"].includes(source.type)) throw notFound();
    // Карту клиента списала платёжная система: исправить это записью в CRM нельзя, только вернуть деньги.
    if (source.method === "online") throw new AppError(409, "online_not_reversible");
    // Курьер блокируется раньше клиента, как и при отправке заказа.
    if (source.cashHolderId) await lockCourier(tx, source.cashHolderId);
    const { order } = await lockOrder(tx, actor, source.orderId);
    const [already] = await tx.select({ id: financeTransactions.id }).from(financeTransactions).where(eq(financeTransactions.relatedId, source.id));
    if (already) throw new AppError(409, "already_reversed");
    // Эти деньги уже вернули: без проверки получилось бы, что компания получила меньше нуля.
    if ((await balanceOf(tx, order.id)).received < source.paidDelta) throw new AppError(409, "reverse_refund_first");

    let cashHolderId = source.cashHolderId;
    if (cashHolderId) {
      // Если курьер уже сдал эти деньги, они лежат в кассе и уходят из неё.
      const held = (await courierCash(tx, [cashHolderId])).get(cashHolderId) ?? 0;
      if (held < source.paidDelta) cashHolderId = null;
    }
    await tx.insert(financeTransactions).values({
      type: "correction",
      paidDelta: -source.paidDelta,
      method: source.method,
      cashHolderId,
      relatedId: source.id,
      comment: input.comment,
      orderId: order.id,
      clientId: order.clientId,
      actorId: actor.id,
    });
    await addEvent(tx, actor, order.id, "correction", { amount: -source.paidDelta }, input.comment);
    await writeAudit(tx, {
      actorId: actor.id,
      action: "finance_corrected",
      entityType: "order",
      entityId: order.id,
      entityName: orderNumber(order.number),
      after: { amount: -source.paidDelta, comment: input.comment },
      ip: actor.ip,
    });
    await noticeOverpaid(tx, actor, order);
    return { remaining: (await balanceOf(tx, order.id)).remaining };
  });
}

async function lockCourier(tx: Db, courierId: string) {
  const [courier] = await tx.select({ id: employees.id, fullName: employees.fullName }).from(employees).where(eq(employees.id, courierId)).for("no key update");
  if (!courier) throw notFound();
  return courier;
}

export async function handOverCash(db: Db, actor: Actor, key: string, input: z.infer<typeof handoverInput>) {
  assertAdmin(actor);
  return once(db, actor, key, ["handover", input], async (tx) => {
    const courier = await lockCourier(tx, input.courierId);
    const held = (await courierCash(tx, [courier.id])).get(courier.id) ?? 0;
    if (input.amount > held) throw fieldError("amount", "handover_too_big", 409, { available: Math.max(0, held) });
    await tx.insert(cashHandovers).values({ courierId: courier.id, amount: input.amount, comment: input.comment, actorId: actor.id });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "cash_handed_over",
      entityType: "employee",
      entityId: courier.id,
      entityName: courier.fullName,
      after: { amount: input.amount, ...(input.comment && { comment: input.comment }) },
      ip: actor.ip,
    });
    return { left: held - input.amount };
  });
}

export const transactionFilter = z.object({
  q: search.default(""),
  type: z.enum(["all", "money", "payment", "refund", "correction", "charge"]).catch("all"),
  ...optionalRange,
  page,
});
const CHARGES = ["charge", "charge_adjustment", "charge_reversal", "return_credit"] as const;

const reversal = alias(financeTransactions, "reversal");
const transactionColumns = {
  id: financeTransactions.id,
  type: financeTransactions.type,
  chargeDelta: financeTransactions.chargeDelta,
  paidDelta: financeTransactions.paidDelta,
  method: financeTransactions.method,
  withCourier: sql<boolean>`${financeTransactions.cashHolderId} is not null`,
  comment: financeTransactions.comment,
  createdAt: financeTransactions.createdAt,
  orderId: orders.id,
  orderNumber: orders.number,
  clientName: clients.fullName,
  actorName: employees.fullName,
  isReversed: sql<boolean>`${reversal.id} is not null`,
};
const selectTransactions = (db: Db) =>
  db
    .select(transactionColumns)
    .from(financeTransactions)
    .innerJoin(orders, eq(orders.id, financeTransactions.orderId))
    .innerJoin(clients, eq(clients.id, financeTransactions.clientId))
    .innerJoin(employees, eq(employees.id, financeTransactions.actorId))
    .leftJoin(reversal, eq(reversal.relatedId, financeTransactions.id));
const withOrderNumber = <T extends { orderNumber: number }>(row: T) => ({ ...row, orderNumber: orderNumber(row.orderNumber) });

/** Поиск по номеру: «ORD-000012», «12». */
export const matchesNumber = (query: string) => {
  const digits = query.replace(/^ord-?/i, "");
  return /^\d{1,9}$/.test(digits) ? eq(orders.number, Number(digits)) : undefined;
};

export async function listTransactions(db: Db, actor: Actor, filter: z.infer<typeof transactionFilter>, size = PAGE_SIZE) {
  assertAdmin(actor);
  const groups = { charge: [...CHARGES], money: ["payment", "refund", "correction"] as const };
  const types = filter.type === "charge" || filter.type === "money" ? groups[filter.type] : [filter.type as "payment"];
  const where = and(
    filter.type === "all" ? undefined : inArray(financeTransactions.type, types),
    withinOptional(financeTransactions.createdAt, filter),
    filter.q ? or(contains([clients.fullName, clients.salon], filter.q), matchesNumber(filter.q)) : undefined,
  );
  const [items, [total]] = await Promise.all([
    selectTransactions(db)
      .where(where)
      .orderBy(desc(financeTransactions.seq))
      .limit(size)
      .offset((filter.page - 1) * size),
    db
      .select({ value: count() })
      .from(financeTransactions)
      .innerJoin(orders, eq(orders.id, financeTransactions.orderId))
      .innerJoin(clients, eq(clients.id, financeTransactions.clientId))
      .where(where),
  ]);
  return { items: items.map(withOrderNumber), page: filter.page, pages: pageCount(total?.value ?? 0, size) };
}

export async function clientTransactions(db: Db, actor: Actor, clientId: string) {
  assertOffice(actor);
  const client = await findVisibleClient(db, actor, clientId);
  const items = await selectTransactions(db).where(eq(financeTransactions.clientId, client.id)).orderBy(desc(financeTransactions.seq)).limit(100);
  return { items: items.map(withOrderNumber) };
}

export async function orderTransactions(db: Db, orderId: string) {
  return (await selectTransactions(db).where(eq(financeTransactions.orderId, orderId)).orderBy(asc(financeTransactions.seq))).map(withOrderNumber);
}

/** Граница просрочки: доставлено раньше этого момента и до сих пор не оплачено. */
const overdueBefore = (days: number) => sql`now() - make_interval(days => ${days})`;

export const debtFilter = z.object({ state: z.enum(["all", "overdue", "refund"]).catch("all"), page });

/** Заказы с задолженностью или переплатой, которую нужно вернуть. */
export async function listDebts(db: Db, actor: Actor, filter: z.infer<typeof debtFilter>, size = PAGE_SIZE) {
  assertAdmin(actor);
  const { overdueDays } = await getSettings(db);
  const balances = orderBalances(db);
  const remaining = remainingOf(balances);
  const isOverdue = sql<boolean>`coalesce(${orders.status} = 'delivered' and ${orders.deliveredAt} < ${overdueBefore(overdueDays)}, false)`;
  const where =
    filter.state === "refund" ? lt(remaining, 0) : and(gt(remaining, 0), isOwed, filter.state === "overdue" ? isOverdue : undefined);
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: orders.id,
        number: orders.number,
        status: orders.status,
        clientId: clients.id,
        clientName: clients.fullName,
        clientPhone: clients.phone,
        ownerName: employees.fullName,
        deliveredAt: orders.deliveredAt,
        remaining,
        isOverdue,
      })
      .from(orders)
      .innerJoin(balances, eq(balances.orderId, orders.id))
      .innerJoin(clients, eq(clients.id, orders.clientId))
      .innerJoin(employees, eq(employees.id, orders.ownerId))
      .where(where)
      .orderBy(sql`${orders.deliveredAt} asc nulls last`, asc(orders.number))
      .limit(size)
      .offset((filter.page - 1) * size),
    db.select({ value: count() }).from(orders).innerJoin(balances, eq(balances.orderId, orders.id)).where(where),
  ]);
  return { items: items.map((row) => ({ ...row, number: orderNumber(row.number) })), page: filter.page, pages: pageCount(total?.value ?? 0, size) };
}

export async function listCourierCash(db: Db, actor: Actor) {
  assertAdmin(actor);
  const courier = alias(employees, "courier");
  const [cash, handovers] = await Promise.all([
    courierCash(db),
    db
      .select({ id: cashHandovers.id, courierName: courier.fullName, amount: cashHandovers.amount, comment: cashHandovers.comment, actorName: employees.fullName, createdAt: cashHandovers.createdAt })
      .from(cashHandovers)
      .innerJoin(courier, eq(courier.id, cashHandovers.courierId))
      .innerJoin(employees, eq(employees.id, cashHandovers.actorId))
      .orderBy(desc(cashHandovers.createdAt))
      .limit(PAGE_SIZE),
  ]);
  const holders = [...cash].filter(([, value]) => value !== 0);
  const people =
    holders.length === 0
      ? []
      : await db
          .select({ id: employees.id, fullName: employees.fullName })
          .from(employees)
          .where(inArray(employees.id, holders.map(([courierId]) => courierId)))
          .orderBy(alphabetical(employees.fullName));
  return { couriers: people.map((person) => ({ ...person, amount: cash.get(person.id) ?? 0 })), handovers };
}

/** Итоги для страницы финансов. */
export async function financeSummary(db: Db, actor: Actor) {
  assertAdmin(actor);
  const { overdueDays } = await getSettings(db);
  const balances = orderBalances(db);
  const remaining = remainingOf(balances);
  const sum = (value: ReturnType<typeof sql>, where: ReturnType<typeof and>) =>
    sql<number>`coalesce(sum(${value}) filter (where ${where}), 0)`.mapWith(Number);
  const isOverdue = and(isOwed, eq(orders.status, "delivered"), sql`${orders.deliveredAt} < ${overdueBefore(overdueDays)}`);
  const [[row], cash] = await Promise.all([
    db
      .select({
        expected: sum(remaining, and(gt(remaining, 0), inArray(orders.status, ["confirmed", "packing"]))),
        withCourier: sum(remaining, and(gt(remaining, 0), eq(orders.status, "shipping"), eq(orders.paymentPlan, "cash_on_delivery"))),
        debt: sum(remaining, and(gt(remaining, 0), isOwed)),
        overdue: sum(remaining, and(gt(remaining, 0), isOverdue)),
        overdueOrders: sql<number>`count(*) filter (where ${remaining} > 0 and ${isOverdue})`.mapWith(Number),
        toRefund: sum(sql`-(${remaining})`, lt(remaining, 0)),
      })
      .from(orders)
      .innerJoin(balances, eq(balances.orderId, orders.id)),
    courierCash(db),
  ]);
  return { ...row!, courierCash: [...cash.values()].reduce((total, value) => total + value, 0) };
}
