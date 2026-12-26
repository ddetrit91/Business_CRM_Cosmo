import { and, eq, inArray, ne, not, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { Db } from "../db/client";
import { cashHandovers, financeTransactions, orders, type Client } from "../db/schema";
import { AppError } from "../errors";

const charged = sql<number>`coalesce(sum(${financeTransactions.chargeDelta}), 0)`.mapWith(Number);
const received = sql<number>`coalesce(sum(${financeTransactions.paidDelta}), 0)`.mapWith(Number);

/** Начислено и получено по каждому заказу. Копий этих сумм нигде нет. */
export const orderBalances = (db: Db) =>
  db
    .select({ orderId: financeTransactions.orderId, charged: charged.as("charged"), received: received.as("received") })
    .from(financeTransactions)
    .groupBy(financeTransactions.orderId)
    .as("order_balances");
export type OrderBalances = ReturnType<typeof orderBalances>;

/** Сколько клиент ещё должен по заказу. Меньше нуля — нужно вернуть деньги. */
export const remainingOf = (balances: OrderBalances) =>
  sql<number>`coalesce(${balances.charged}, 0) - coalesce(${balances.received}, 0)`.mapWith(Number);

/** Суммы для списка заказов, где у черновика операций ещё нет. */
export const orderDebtColumns = (balances: OrderBalances) => ({
  charged: sql<number>`coalesce(${balances.charged}, 0)`.mapWith(Number),
  received: sql<number>`coalesce(${balances.received}, 0)`.mapWith(Number),
  remaining: remainingOf(balances),
});

export async function balanceOf(tx: Db, orderId: string) {
  const [row] = await tx.select({ charged, received }).from(financeTransactions).where(eq(financeTransactions.orderId, orderId));
  const { charged: due = 0, received: paid = 0 } = row ?? {};
  return { charged: due, received: paid, remaining: due - paid };
}

/** Отправленные и доставленные заказы. То, что ещё должен получить курьер, задолженностью не считается. */
export const isOwed = or(eq(orders.status, "delivered"), and(eq(orders.status, "shipping"), ne(orders.paymentPlan, "cash_on_delivery")))!;

const isCommitted = and(inArray(orders.status, ["confirmed", "packing"]), eq(orders.paymentPlan, "credit"))!;

/** Переплата по одному заказу не уменьшает долг по другому, поэтому складываются только положительные остатки. */
const unpaidTotal = (balances: OrderBalances) => sql<number>`coalesce(sum(greatest(${remainingOf(balances)}, 0)), 0)`.mapWith(Number);

/** Задолженность клиента. С ней сравнивается лимит долга. */
export const clientDebt = (tx: Db, clientId: string, exceptOrderId?: string) =>
  unpaid(tx, clientId, isOwed, exceptOrderId ? ne(orders.id, exceptOrderId) : undefined);

/** Неоплаченное по заказам «В долг», которые подтверждены, но не отправлены. Долгом это станет при отправке, а лимит занимает уже сейчас. */
export const clientCommitted = (tx: Db, clientId: string, exceptOrderId?: string) =>
  unpaid(tx, clientId, isCommitted, exceptOrderId ? ne(orders.id, exceptOrderId) : undefined);

/** Сколько лимита занято у каждого из клиентов: долг и подтверждённые заказы «В долг». */
export async function creditUsed(tx: Db, clientIds: SQLWrapper) {
  const balances = orderBalances(tx);
  const rows = await tx
    .select({ clientId: orders.clientId, value: unpaidTotal(balances) })
    .from(orders)
    .innerJoin(balances, eq(balances.orderId, orders.id))
    .where(and(inArray(orders.clientId, clientIds), or(isOwed, isCommitted)))
    .groupBy(orders.clientId);
  return new Map(rows.map((row) => [row.clientId, row.value]));
}

/** Заказ «В долг» должен помещаться в свободный лимит уже при подтверждении. Сам заказ в занятое не входит. */
export async function assertCreditLimit(tx: Db, client: Client, orderId: string, amount: number) {
  if (amount <= 0) return;
  const used = (await clientDebt(tx, client.id, orderId)) + (await clientCommitted(tx, client.id, orderId));
  if (used + amount <= client.creditLimit) return;
  throw new AppError(409, "credit_limit", { values: { amount, available: Math.max(0, client.creditLimit - used), limit: client.creditLimit } });
}

/** Сколько клиент ещё заплатит по заказам, которые не получил. Долгом это не считается. */
export const clientExpected = (tx: Db, clientId: string) => unpaid(tx, clientId, not(isOwed));

async function unpaid(tx: Db, clientId: string, ...conditions: (SQL | undefined)[]) {
  const balances = orderBalances(tx);
  const [row] = await tx
    .select({ value: unpaidTotal(balances) })
    .from(orders)
    .innerJoin(balances, eq(balances.orderId, orders.id))
    .where(and(eq(orders.clientId, clientId), ...conditions));
  return row?.value ?? 0;
}

/** Наличные, которые курьеры получили и ещё не сдали в кассу. */
export async function courierCash(tx: Db, courierIds?: string[]) {
  const only = (column: typeof financeTransactions.cashHolderId | typeof cashHandovers.courierId) =>
    courierIds ? inArray(column, courierIds) : sql`${column} is not null`;
  const [taken, handed] = await Promise.all([
    tx
      .select({ courierId: financeTransactions.cashHolderId, value: received })
      .from(financeTransactions)
      .where(only(financeTransactions.cashHolderId))
      .groupBy(financeTransactions.cashHolderId),
    tx
      .select({ courierId: cashHandovers.courierId, value: sql<number>`sum(${cashHandovers.amount})`.mapWith(Number) })
      .from(cashHandovers)
      .where(only(cashHandovers.courierId))
      .groupBy(cashHandovers.courierId),
  ]);
  const cash = new Map(taken.map((row) => [row.courierId!, row.value]));
  for (const row of handed) cash.set(row.courierId, (cash.get(row.courierId) ?? 0) - row.value);
  return cash;
}
