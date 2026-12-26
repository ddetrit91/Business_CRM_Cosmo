import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { clients, financeTransactions, orderItems, orders } from "../db/schema";
import { orderNumber } from "../orders/calc";
import { readToken } from "./token";

/** Чек по одной оплате. Собирается из записей заказа и финансов, отдельной копии сумм нет. */
export async function findReceipt(db: Db, token: string) {
  const id = readToken("receipt", token);
  if (!id) return null;
  const [found] = await db
    .select({ payment: financeTransactions, order: orders, clientName: clients.fullName, salon: clients.salon, language: clients.language })
    .from(financeTransactions)
    .innerJoin(orders, eq(orders.id, financeTransactions.orderId))
    .innerJoin(clients, eq(clients.id, financeTransactions.clientId))
    .where(and(eq(financeTransactions.id, id), eq(financeTransactions.type, "payment")));
  if (!found) return null;
  const { payment, order, clientName, salon, language } = found;
  const [items, [money]] = await Promise.all([
    db
      .select({ id: orderItems.id, nameRu: orderItems.nameRu, nameUz: orderItems.nameUz, quantity: orderItems.quantity, unitPrice: orderItems.unitPrice, lineTotal: orderItems.lineTotal })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id))
      .orderBy(asc(orderItems.position)),
    db
      .select({
        refunded: sql<number>`coalesce(-sum(${financeTransactions.paidDelta}) filter (where ${financeTransactions.type} = 'refund'), 0)`.mapWith(Number),
        isReversed: sql<boolean>`coalesce(bool_or(${financeTransactions.type} = 'correction' and ${financeTransactions.relatedId} = ${payment.id}), false)`,
      })
      .from(financeTransactions)
      .where(eq(financeTransactions.orderId, order.id)),
  ]);
  return {
    number: `CHK-${String(payment.seq).padStart(6, "0")}`,
    paidAt: payment.createdAt,
    amount: payment.paidDelta,
    method: payment.method,
    /** Оплату записали по ошибке и отменили: чек больше ничего не подтверждает. */
    isReversed: money!.isReversed,
    refunded: money!.refunded,
    order: { number: orderNumber(order.number), itemsTotal: order.itemsTotal, discount: order.discountAmount, bonus: order.bonusSpent, delivery: order.deliveryFee, total: order.total },
    client: { name: clientName, salon, language },
    items,
  };
}
