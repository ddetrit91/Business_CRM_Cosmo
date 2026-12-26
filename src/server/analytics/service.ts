import { and, asc, desc, eq, exists, sql, type SQL } from "drizzle-orm";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { listCategories } from "../catalog/service";
import { inactiveClients, lastPurchases } from "../clients/stats";
import type { Db } from "../db/client";
import { categories, clients, employees, financeTransactions, orderItems, orders, products, returnItems, returns, stockLevels } from "../db/schema";
import { isOwed, orderBalances, remainingOf } from "../finance/ledger";
import { expiredBefore, getSettings } from "../settings/service";
import { availableQuantity, lotTotals, inTransitCost } from "../stock/levels";
import { listLots } from "../stock/service";
import { bucketOf, bucketsOf, unitFor, within, type Period, type Range } from "./period";

const sum = (value: SQL) => sql<number>`coalesce(sum(${value}), 0)`.mapWith(Number);
const amount = sql<number>`count(*)`.mapWith(Number);
const revenue = sum(sql`${orders.total} - ${orders.deliveryFee}`);

/** Менеджер считает только заказы, за которые отвечает. Чужие в его показатели не попадают. */
const ownOrders = (actor: Actor) => (actor.role === "admin" ? undefined : eq(orders.ownerId, actor.id));
const ownClients = (actor: Actor) => (actor.role === "admin" ? undefined : eq(clients.ownerId, actor.id));

const delivered = (actor: Actor, range: Range) => and(eq(orders.status, "delivered"), within(orders.deliveredAt, range), ownOrders(actor));
const completedReturns = (actor: Actor, range: Range) => and(eq(returns.status, "completed"), within(returns.closedAt, range), ownOrders(actor));

/** Продажи и возвраты за период. Возврат относится к дню, когда приняли товар, и прошлую выручку не меняет. */
async function sales(db: Db, actor: Actor, range: Range) {
  const [[sold], [returned]] = await Promise.all([
    db.select({ revenue, deliveryFees: sum(sql`${orders.deliveryFee}`), orders: amount }).from(orders).where(delivered(actor, range)),
    db
      .select({ sum: sum(sql`${returnItems.net}`), count: sql<number>`count(distinct ${returns.id})`.mapWith(Number) })
      .from(returns)
      .innerJoin(orders, eq(orders.id, returns.orderId))
      .innerJoin(returnItems, eq(returnItems.returnId, returns.id))
      .where(completedReturns(actor, range)),
  ]);
  const { revenue: total = 0, deliveryFees = 0, orders: count = 0 } = sold ?? {};
  return {
    revenue: total,
    deliveryFees,
    deliveredOrders: count,
    averageOrder: count > 0 ? Math.floor(total / count) : 0,
    returns: returned?.sum ?? 0,
    returnsCount: returned?.count ?? 0,
    netRevenue: total - (returned?.sum ?? 0),
  };
}

/** Деньги и прибыль компании. Только для администратора. */
async function money(db: Db, actor: Actor, range: Range, netRevenue: number) {
  const [[flow], [cost], [restored]] = await Promise.all([
    db.select({ received: sum(sql`${financeTransactions.paidDelta}`) }).from(financeTransactions).where(within(financeTransactions.createdAt, range)),
    db.select({ value: sum(sql`${orderItems.unitCost} * ${orderItems.quantity}`) }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(delivered(actor, range)),
    db
      .select({ value: sum(sql`${orderItems.unitCost} * ${returnItems.good}`) })
      .from(returnItems)
      .innerJoin(returns, eq(returns.id, returnItems.returnId))
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .innerJoin(orders, eq(orders.id, returns.orderId))
      .where(completedReturns(actor, range)),
  ]);
  return { received: flow?.received ?? 0, grossProfit: netRevenue - (cost?.value ?? 0) + (restored?.value ?? 0) };
}

async function newClients(db: Db, actor: Actor, range: Range) {
  const hasPurchase = exists(db.select({ one: sql`1` }).from(orders).where(and(eq(orders.clientId, clients.id), eq(orders.status, "delivered"))));
  const [row] = await db
    .select({ created: amount, bought: sql<number>`count(*) filter (where ${hasPurchase})`.mapWith(Number) })
    .from(clients)
    .where(and(within(clients.createdAt, range), ownClients(actor)));
  return { created: row?.created ?? 0, bought: row?.bought ?? 0 };
}

async function totals(db: Db, actor: Actor, range: Range) {
  const [sold, people] = await Promise.all([sales(db, actor, range), newClients(db, actor, range)]);
  return { ...sold, newClients: people.created, newBuyers: people.bought, ...(actor.role === "admin" && (await money(db, actor, range, sold.netRevenue))) };
}
export type Totals = Awaited<ReturnType<typeof totals>>;

/** Долг и просрочка на сейчас. У менеджера — по его клиентам. */
async function debts(db: Db, actor: Actor, overdueDays: number) {
  const balances = orderBalances(db);
  const left = sql`greatest(${remainingOf(balances)}, 0)`;
  const [row] = await db
    .select({
      total: sum(left),
      overdue: sql<number>`coalesce(sum(${left}) filter (where ${orders.status} = 'delivered' and ${orders.deliveredAt} < now() - make_interval(days => ${overdueDays})), 0)`.mapWith(Number),
    })
    .from(orders)
    .innerJoin(balances, eq(balances.orderId, orders.id))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .where(and(isOwed, ownClients(actor)));
  return { total: row?.total ?? 0, overdue: row?.overdue ?? 0 };
}

export async function analyticsSummary(db: Db, actor: Actor, period: Period) {
  assertOffice(actor);
  const unit = unitFor(period.days);
  const bucket = bucketOf(orders.deliveredAt, unit);
  const { overdueDays } = await getSettings(db);
  const [current, previous, statuses, byBucket, debt] = await Promise.all([
    totals(db, actor, period),
    totals(db, actor, period.previous),
    db.select({ status: orders.status, count: amount }).from(orders).where(and(within(orders.createdAt, period), ownOrders(actor))).groupBy(orders.status),
    db.select({ key: bucket, value: revenue }).from(orders).where(delivered(actor, period)).groupBy(bucket),
    debts(db, actor, overdueDays),
  ]);
  const values = new Map(byBucket.map((row) => [row.key, row.value]));
  return {
    period,
    current,
    previous,
    orders: Object.fromEntries(statuses.map((row) => [row.status, row.count])) as Partial<Record<(typeof statuses)[number]["status"], number>>,
    chart: { unit, points: bucketsOf(period, unit).map(({ key, ...range }) => ({ ...range, value: values.get(key) ?? 0 })) },
    debt,
  };
}
export type AnalyticsSummary = Awaited<ReturnType<typeof analyticsSummary>>;

/** Продажи по товарам. Прибыль по товару видит только администратор. */
export async function productReport(db: Db, actor: Actor, period: Period) {
  assertOffice(actor);
  const isAdmin = actor.role === "admin";
  const quantity = sum(sql`${orderItems.quantity}`);
  const net = sum(sql`${orderItems.lineNet}`);
  const category = { categoryId: categories.id, categoryRu: categories.nameRu, categoryUz: categories.nameUz };
  const [sold, returned] = await Promise.all([
    db
      .select({ productId: products.id, sku: products.sku, nameRu: products.nameRu, nameUz: products.nameUz, ...category, quantity, net, cost: sum(sql`${orderItems.unitCost} * ${orderItems.quantity}`) })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(products, eq(products.id, orderItems.productId))
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .where(delivered(actor, period))
      .groupBy(products.id, categories.id),
    db
      .select({
        productId: products.id,
        sku: products.sku,
        nameRu: products.nameRu,
        nameUz: products.nameUz,
        ...category,
        quantity: sum(sql`${returnItems.good} + ${returnItems.damaged}`),
        net: sum(sql`${returnItems.net}`),
        restored: sum(sql`${orderItems.unitCost} * ${returnItems.good}`),
      })
      .from(returnItems)
      .innerJoin(returns, eq(returns.id, returnItems.returnId))
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .innerJoin(products, eq(products.id, orderItems.productId))
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .innerJoin(orders, eq(orders.id, returns.orderId))
      .where(completedReturns(actor, period))
      .groupBy(products.id, categories.id),
  ]);
  const back = new Map(returned.map((row) => [row.productId, row]));
  // Товар могли только вернуть: продали его раньше этого периода.
  const onlyReturned = returned.filter((row) => !sold.some((item) => item.productId === row.productId)).map((row) => ({ ...row, quantity: 0, net: 0, cost: 0 }));
  return [...sold, ...onlyReturned]
    .map(({ productId, sku, nameRu, nameUz, categoryId, categoryRu, categoryUz, quantity: count, net: income, cost }) => {
      const { quantity: returnedQuantity = 0, net: returnedNet = 0, restored = 0 } = back.get(productId) ?? {};
      return { productId, sku, nameRu, nameUz, categoryId, categoryRu, categoryUz, quantity: count, net: income, returnedQuantity, returnedNet, ...(isAdmin && { profit: income - returnedNet - cost + restored }) };
    })
    .sort((a, b) => b.net - a.net || a.nameRu.localeCompare(b.nameRu, "ru"));
}
export type ProductReport = Awaited<ReturnType<typeof productReport>>;

/** Больше пяти цветов на круге не различить: остальные категории собираются в один кусок. */
const PIE_SECTIONS = 5;
const LEADERS = 5;
const OTHER_TONE = 0;

/** Целые проценты, которые вместе дают ровно 100: недостающие получают куски с самым большим остатком. */
export function wholePercents(values: number[]) {
  const total = values.reduce((result, value) => result + value, 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((value) => (value / total) * 100);
  const percents = exact.map(Math.floor);
  const missing = 100 - percents.reduce((result, value) => result + value, 0);
  const byRest = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest);
  for (const { index } of byRest.slice(0, missing)) percents[index]! += 1;
  return percents;
}

/** Из чего сложилась выручка: доли категорий в деньгах и лидеры в штуках, общие и внутри каждой категории. */
export async function productMix(db: Db, actor: Actor, period: Period) {
  assertOffice(actor);
  const [report, known] = await Promise.all([productReport(db, actor, period), listCategories(db, actor)]);
  const sold = report.filter((row) => row.quantity > 0);
  const groups = known
    .map(({ id, nameRu, nameUz }) => ({ id: id as string | null, nameRu, nameUz, rows: sold.filter((row) => row.categoryId === id) }))
    .map((group) => ({ ...group, net: group.rows.reduce((result, row) => result + row.net, 0) }))
    .filter((group) => group.net > 0)
    .sort((a, b) => b.net - a.net);
  const rest = groups.splice(PIE_SECTIONS);
  // У первых пяти категорий справочника цвет свой и не зависит от продаж. Шестая и дальше берут свободный.
  const free = new Set(Array.from({ length: PIE_SECTIONS }, (_, index) => index + 1));
  const tones = new Map<string | null, number>();
  for (const [index, { id }] of known.entries()) {
    if (!groups.some((group) => group.id === id)) continue;
    const tone = free.has(index + 1) ? index + 1 : [...free][0]!;
    free.delete(tone);
    tones.set(id, tone);
  }
  if (rest.length > 0) groups.push({ id: null, nameRu: "", nameUz: "", rows: rest.flatMap((group) => group.rows), net: rest.reduce((result, group) => result + group.net, 0) });

  const total = groups.reduce((result, group) => result + group.net, 0);
  const percents = wholePercents(groups.map((group) => group.net));
  const leadersOf = (rows: ProductReport) =>
    rows
      .toSorted((a, b) => b.quantity - a.quantity || b.net - a.net)
      .slice(0, LEADERS)
      .map(({ productId, nameRu, nameUz, quantity, categoryId }) => ({ id: productId, nameRu, nameUz, quantity, tone: tones.get(categoryId) ?? OTHER_TONE }));
  return {
    quantity: sold.reduce((result, row) => result + row.quantity, 0),
    leaders: leadersOf(sold),
    sections: groups.map(({ rows, ...group }, index) => ({ ...group, share: (group.net / total) * 100, percent: percents[index]!, tone: tones.get(group.id) ?? OTHER_TONE, leaders: leadersOf(rows) })),
  };
}

/** Сравнение сотрудников. Менеджеру чужие результаты не показываются. */
export async function employeeReport(db: Db, actor: Actor, period: Period) {
  assertAdmin(actor);
  const [people, created, sold, returned] = await Promise.all([
    db.select({ id: employees.id, fullName: employees.fullName, position: employees.position }).from(employees).orderBy(asc(employees.fullName)),
    db.select({ id: orders.ownerId, count: amount }).from(orders).where(within(orders.createdAt, period)).groupBy(orders.ownerId),
    db.select({ id: orders.ownerId, count: amount, revenue }).from(orders).where(delivered(actor, period)).groupBy(orders.ownerId),
    db
      .select({ id: orders.ownerId, net: sum(sql`${returnItems.net}`) })
      .from(returnItems)
      .innerJoin(returns, eq(returns.id, returnItems.returnId))
      .innerJoin(orders, eq(orders.id, returns.orderId))
      .where(completedReturns(actor, period))
      .groupBy(orders.ownerId),
  ]);
  return people
    .map((person) => {
      const sale = sold.find((row) => row.id === person.id);
      return {
        ...person,
        created: created.find((row) => row.id === person.id)?.count ?? 0,
        delivered: sale?.count ?? 0,
        revenue: sale?.revenue ?? 0,
        returns: returned.find((row) => row.id === person.id)?.net ?? 0,
        averageOrder: sale ? Math.floor(sale.revenue / sale.count) : 0,
      };
    })
    .filter((row) => row.created + row.delivered + row.returns > 0)
    .sort((a, b) => b.revenue - a.revenue);
}
export type EmployeeReport = Awaited<ReturnType<typeof employeeReport>>;

const TOP_CLIENTS = 20;

export async function clientReport(db: Db, actor: Actor, period: Period, limit = TOP_CLIENTS) {
  assertOffice(actor);
  const purchases = lastPurchases(db);
  const [top, people, [inactive]] = await Promise.all([
    db
      .select({ id: clients.id, fullName: clients.fullName, salon: clients.salon, ownerId: clients.ownerId, orders: amount, revenue })
      .from(orders)
      .innerJoin(clients, eq(clients.id, orders.clientId))
      .where(delivered(actor, period))
      .groupBy(clients.id)
      .orderBy(desc(revenue), asc(clients.fullName))
      .limit(limit),
    newClients(db, actor, period),
    db.select({ count: amount }).from(clients).leftJoin(purchases, eq(purchases.clientId, clients.id)).where(and(ownClients(actor), await inactiveClients(db, purchases))),
  ]);
  // Клиента могли передать: его покупки остаются в показателях, а карточка уже закрыта.
  const rows = top.map(({ ownerId, ...row }) => ({ ...row, canOpen: actor.role === "admin" || ownerId === actor.id }));
  return { top: rows, created: people.created, bought: people.bought, inactive: inactive?.count ?? 0 };
}
export type ClientReport = Awaited<ReturnType<typeof clientReport>>;

/** Склад на текущий момент. Стоимость запасов — вместе с товаром в пути, только для администратора. */
export async function stockReport(db: Db, actor: Actor) {
  assertOffice(actor);
  const isAdmin = actor.role === "admin";
  const totalsByLot = lotTotals(db, expiredBefore(await getSettings(db)));
  const available = availableQuantity(totalsByLot.fresh);
  const [rows, lots] = await Promise.all([
    db
      .select({
        id: categories.id,
        nameRu: categories.nameRu,
        nameUz: categories.nameUz,
        products: amount,
        quantity: sum(sql`${stockLevels.onHand}`),
        inTransit: sum(sql`${stockLevels.inTransit}`),
        value: sum(sql`${stockLevels.onHand} * ${products.averageCost} + ${inTransitCost}`),
        low: sql<number>`count(*) filter (where ${available} <= ${products.minStock})`.mapWith(Number),
      })
      .from(products)
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(stockLevels, eq(stockLevels.productId, products.id))
      .leftJoin(totalsByLot, eq(totalsByLot.productId, products.id))
      .where(eq(products.status, "active"))
      .groupBy(categories.id)
      .orderBy(asc(categories.nameRu)),
    listLots(db, actor, { state: "attention" }),
  ]);
  const total = (key: "quantity" | "inTransit" | "value" | "low") => rows.reduce((result, row) => result + row[key], 0);
  const expired = lots.filter((lot) => lot.state === "expired").length;
  return {
    quantity: total("quantity"),
    inTransit: total("inTransit"),
    low: total("low"),
    expired,
    expiring: lots.length - expired,
    ...(isAdmin && { value: total("value") }),
    categories: rows.map(({ value, ...row }) => ({ ...row, ...(isAdmin && { value }) })),
  };
}
export type StockReport = Awaited<ReturnType<typeof stockReport>>;
