import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { assertOffice, type Actor } from "../auth/actor";
import { visibleTo } from "../clients/access";
import type { Db } from "../db/client";
import { clients, employees, orders, products, stockLevels, stockMovements } from "../db/schema";
import { isOwed, orderBalances, remainingOf } from "../finance/ledger";
import { getSettings } from "../settings/service";

/** Долги по клиентам. Общая сумма совпадает с «Задолженностью» на главной странице. */
export async function debtors(db: Db, actor: Actor) {
  assertOffice(actor);
  const { overdueDays } = await getSettings(db);
  const balances = orderBalances(db);
  const left = sql`greatest(${remainingOf(balances)}, 0)`;
  const debt = sql<number>`coalesce(sum(${left}), 0)`.mapWith(Number);
  const overdue = sql<number>`coalesce(sum(${left}) filter (where ${orders.status} = 'delivered' and ${orders.deliveredAt} < now() - make_interval(days => ${overdueDays})), 0)`.mapWith(Number);
  const rows = await db
    .select({ client: clients.fullName, salon: clients.salon, manager: employees.fullName, debt, overdue })
    .from(orders)
    .innerJoin(balances, eq(balances.orderId, orders.id))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .innerJoin(employees, eq(employees.id, clients.ownerId))
    .where(and(isOwed, visibleTo(actor)))
    .groupBy(clients.id, employees.id)
    .having(gt(sql`sum(${left})`, 0))
    .orderBy(desc(debt), asc(clients.fullName));
  const total = (key: "debt" | "overdue") => rows.reduce((sum, row) => sum + row[key], 0);
  return { count: rows.length, totalDebt: total("debt"), totalOverdue: total("overdue"), overdueAfterDays: overdueDays, rows };
}

/** Товары с остатком, начиная с тех, что реже всего продавались. */
export async function slowProducts(db: Db, actor: Actor, days: number) {
  assertOffice(actor);
  const sold = sql<number>`coalesce(-sum(${stockMovements.inTransitDelta}) filter (where ${stockMovements.type} = 'sale' and ${stockMovements.createdAt} > now() - make_interval(days => ${days})), 0)`.mapWith(Number);
  const last = sql<string | null>`to_char(max(${stockMovements.createdAt}) filter (where ${stockMovements.type} = 'sale') at time zone 'Asia/Tashkent', 'DD.MM.YYYY')`;
  return db
    .select({ id: products.id, product: products.nameRu, productUz: products.nameUz, sku: products.sku, onHand: stockLevels.onHand, sold, lastSale: last })
    .from(products)
    .innerJoin(stockLevels, eq(stockLevels.productId, products.id))
    .leftJoin(stockMovements, eq(stockMovements.productId, products.id))
    .where(and(eq(products.status, "active"), gt(stockLevels.onHand, 0)))
    .groupBy(products.id, stockLevels.onHand)
    .orderBy(asc(sold), desc(stockLevels.onHand), asc(products.nameRu));
}
