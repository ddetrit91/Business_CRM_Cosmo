import { and, asc, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { optionalRange, withinOptional } from "../analytics/period";
import { assertOffice, type Actor } from "../auth/actor";
import { bonusBalance, bonusBasis } from "../bonuses/service";
import type { Db } from "../db/client";
import { contains, PAGE_SIZE, pageCount } from "../db/query";
import { bonusTransactions, clients, employees, orderItems, orders, returnItems, returns } from "../db/schema";
import { notFound } from "../errors";
import { balanceOf } from "../finance/ledger";
import { matchesNumber } from "../finance/service";
import { readableBy } from "../orders/access";
import { orderNumber } from "../orders/calc";
import { getSettings } from "../settings/service";
import { id, isId, page, search } from "../validation";
import { returnedQuantities, returnNumber } from "./service";

const STATUSES = ["requested", "approved", "completed", "rejected"] as const;
export const returnFilter = z.object({ q: search.default(""), state: z.enum(["open", ...STATUSES, "all"]).catch("open"), owner: id.optional().catch(undefined), ...optionalRange, page });

const matchesReturn = (query: string) => {
  const digits = query.replace(/^ret-?/i, "");
  return /^\d{1,9}$/.test(digits) ? eq(returns.number, Number(digits)) : undefined;
};

const totalOf = (column: typeof returnItems.net | typeof returnItems.quantity) =>
  sql<number>`(select coalesce(sum(${column}), 0) from ${returnItems} where ${returnItems.returnId} = ${returns.id})`.mapWith(Number);

export async function listReturns(db: Db, actor: Actor, filter: z.infer<typeof returnFilter>) {
  assertOffice(actor);
  const where = and(
    readableBy(actor),
    filter.state === "all" ? undefined : filter.state === "open" ? inArray(returns.status, ["requested", "approved"]) : eq(returns.status, filter.state),
    filter.owner ? eq(orders.ownerId, filter.owner) : undefined,
    withinOptional(filter.state === "completed" ? returns.closedAt : returns.createdAt, filter),
    filter.q ? or(contains([clients.fullName, clients.salon], filter.q), matchesNumber(filter.q), matchesReturn(filter.q)) : undefined,
  );
  const [items, [found]] = await Promise.all([
    db
      .select({
        id: returns.id,
        number: returns.number,
        status: returns.status,
        reason: returns.reason,
        createdAt: returns.createdAt,
        orderId: orders.id,
        orderNumber: orders.number,
        clientName: clients.fullName,
        ownerName: employees.fullName,
        quantity: totalOf(returnItems.quantity),
        net: totalOf(returnItems.net),
      })
      .from(returns)
      .innerJoin(orders, eq(orders.id, returns.orderId))
      .innerJoin(clients, eq(clients.id, orders.clientId))
      .innerJoin(employees, eq(employees.id, orders.ownerId))
      .where(where)
      .orderBy(desc(returns.number))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(returns).innerJoin(orders, eq(orders.id, returns.orderId)).innerJoin(clients, eq(clients.id, orders.clientId)).where(where),
  ]);
  return {
    items: items.map((row) => ({ ...row, number: returnNumber(row.number), orderNumber: orderNumber(row.orderNumber) })),
    total: found?.value ?? 0,
    page: filter.page,
    pages: pageCount(found?.value ?? 0),
  };
}

export async function getReturn(db: Db, actor: Actor, returnId: string) {
  assertOffice(actor);
  const creator = alias(employees, "creator");
  const approver = alias(employees, "approver");
  const closer = alias(employees, "closer");
  const [found] = isId(returnId)
    ? await db
        .select({ item: returns, order: orders, clientName: clients.fullName, clientOwnerId: clients.ownerId, createdByName: creator.fullName, approvedByName: approver.fullName, closedByName: closer.fullName })
        .from(returns)
        .innerJoin(orders, eq(orders.id, returns.orderId))
        .innerJoin(clients, eq(clients.id, orders.clientId))
        .innerJoin(creator, eq(creator.id, returns.createdBy))
        .leftJoin(approver, eq(approver.id, returns.approvedBy))
        .leftJoin(closer, eq(closer.id, returns.closedBy))
        .where(and(eq(returns.id, returnId), readableBy(actor)))
    : [];
  if (!found) throw notFound();
  const { item, order } = found;
  const isOpen = item.status === "requested" || item.status === "approved";
  const [rows, returned, balance, bonuses, basis, clientBalance] = await Promise.all([
    db
      .select({
        id: returnItems.id,
        orderItemId: orderItems.id,
        productId: orderItems.productId,
        sku: orderItems.sku,
        nameRu: orderItems.nameRu,
        nameUz: orderItems.nameUz,
        bought: orderItems.quantity,
        lineNet: orderItems.lineNet,
        lineBonus: orderItems.lineBonus,
        quantity: returnItems.quantity,
        good: returnItems.good,
        damaged: returnItems.damaged,
        net: returnItems.net,
        bonus: returnItems.bonus,
      })
      .from(returnItems)
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(eq(returnItems.returnId, item.id))
      .orderBy(asc(orderItems.position)),
    returnedQuantities(db, order.id),
    balanceOf(db, order.id),
    db.select({ type: bonusTransactions.type, delta: bonusTransactions.delta }).from(bonusTransactions).where(and(eq(bonusTransactions.returnId, item.id), sql`${bonusTransactions.delta} <> 0`)),
    isOpen ? bonusBasis(db, order) : null,
    // Клиента могли передать другому менеджеру: его баланс прежнему не показываем.
    isOpen && (actor.role === "admin" || found.clientOwnerId === actor.id) ? bonusBalance(db, order.clientId, await getSettings(db)) : null,
  ]);
  return {
    id: item.id,
    number: returnNumber(item.number),
    status: item.status,
    reason: item.reason,
    comment: item.comment,
    rejectReason: item.rejectReason,
    createdAt: item.createdAt,
    createdByName: found.createdByName,
    approvedAt: item.approvedAt,
    approvedByName: found.approvedByName,
    closedAt: item.closedAt,
    closedByName: found.closedByName,
    order: { id: order.id, number: orderNumber(order.number), remaining: balance.remaining },
    clientName: found.clientName,
    /** `returnedBefore` нужен, чтобы заранее показать сумму: доли считаются нарастающим итогом. */
    items: rows.map((row) => ({ ...row, returnedBefore: item.status === "completed" ? 0 : (returned.get(row.orderItemId) ?? 0) })),
    bonuses,
    /** Из чего складывается предварительный расчёт баллов. У закрытого возврата его нет: суммы уже записаны. */
    basis,
    clientBalance,
  };
}
export type ReturnCard = Awaited<ReturnType<typeof getReturn>>;

export async function orderReturns(db: Db, orderId: string) {
  const rows = await db
    .select({ id: returns.id, number: returns.number, status: returns.status, createdAt: returns.createdAt, net: totalOf(returnItems.net) })
    .from(returns)
    .where(eq(returns.orderId, orderId))
    .orderBy(desc(returns.number));
  return rows.map((row) => ({ ...row, number: returnNumber(row.number) }));
}

/** Для главной страницы: сколько заявок ждёт решения и сколько ждёт товар. */
export async function returnSummary(db: Db, actor: Actor) {
  assertOffice(actor);
  const [row] = await db
    .select({
      requested: sql<number>`count(*) filter (where ${returns.status} = 'requested')`.mapWith(Number),
      approved: sql<number>`count(*) filter (where ${returns.status} = 'approved')`.mapWith(Number),
    })
    .from(returns)
    .innerJoin(orders, eq(orders.id, returns.orderId))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .where(readableBy(actor));
  return row ?? { requested: 0, approved: 0 };
}
