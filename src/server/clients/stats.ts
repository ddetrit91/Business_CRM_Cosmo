import { and, desc, eq, inArray, notExists, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { clients, financeTransactions, orderItems, orders, returnItems } from "../db/schema";
import { getSettings } from "../settings/service";

const lastPurchase = sql<Date | null>`max(${orders.deliveredAt})`.mapWith((value: string | Date | null) => value && new Date(value));

/** Последняя покупка каждого клиента: день, когда он получил заказ. */
export const lastPurchases = (db: Db) =>
  db.select({ clientId: orders.clientId, at: lastPurchase.as("last_purchase_at") }).from(orders).where(eq(orders.status, "delivered")).groupBy(orders.clientId).as("last_purchases");

/**
 * Давно не покупал: с последней покупки, а без покупок — с появления в базе, прошло больше дней,
 * чем в настройках, и сейчас у него нет заказа в работе.
 */
export async function inactiveClients(db: Db, purchases: ReturnType<typeof lastPurchases>) {
  const { inactiveDays } = await getSettings(db);
  return and(
    eq(clients.status, "active"),
    sql`coalesce(${purchases.at}, ${clients.createdAt}) < now() - make_interval(days => ${inactiveDays})`,
    notExists(db.select({ one: sql`1` }).from(orders).where(and(eq(orders.clientId, clients.id), inArray(orders.status, ["draft", "confirmed", "packing", "shipping"])))),
  );
}

/** Показатели для карточки. Ничего не хранится: всё считается по заказам и операциям. */
export async function clientStats(db: Db, clientId: string) {
  const isDelivered = and(eq(orders.clientId, clientId), eq(orders.status, "delivered"));
  const purchases = lastPurchases(db);
  const returned = sql`coalesce((select sum(${returnItems.good} + ${returnItems.damaged}) from ${returnItems} where ${returnItems.orderItemId} = ${orderItems.id}), 0)`;
  const kept = sql<number>`sum(${orderItems.quantity} - ${returned})`.mapWith(Number);
  const [[sales], [credits], favourites, [inactive]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)`.mapWith(Number), sum: sql<number>`coalesce(sum(${orders.total} - ${orders.deliveryFee}), 0)`.mapWith(Number), last: lastPurchase })
      .from(orders)
      .where(isDelivered),
    db
      .select({ value: sql<number>`coalesce(-sum(${financeTransactions.chargeDelta}), 0)`.mapWith(Number) })
      .from(financeTransactions)
      .where(and(eq(financeTransactions.clientId, clientId), eq(financeTransactions.type, "return_credit"))),
    db
      .select({ productId: orderItems.productId, nameRu: sql<string>`max(${orderItems.nameRu})`, nameUz: sql<string>`max(${orderItems.nameUz})`, quantity: kept })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(isDelivered)
      .groupBy(orderItems.productId)
      .having(sql`${kept} > 0`)
      .orderBy(desc(kept))
      .limit(3),
    db.select({ id: clients.id }).from(clients).leftJoin(purchases, eq(purchases.clientId, clients.id)).where(and(eq(clients.id, clientId), await inactiveClients(db, purchases))),
  ]);
  const { count = 0, sum = 0, last = null } = sales ?? {};
  const bought = sum - (credits?.value ?? 0);
  return {
    orders: count,
    purchases: bought,
    averageOrder: count > 0 ? Math.floor(bought / count) : 0,
    lastPurchaseAt: last,
    favourites,
    isInactive: inactive !== undefined,
  };
}
export type ClientStats = Awaited<ReturnType<typeof clientStats>>;
