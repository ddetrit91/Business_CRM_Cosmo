import { z } from "zod";
import { formatDay } from "@/components/format";
import { analyticsSummary, employeeReport, productReport } from "../analytics/service";
import { PERIODS, resolvePeriod, type Period } from "../analytics/period";
import { forbidden, notFound, AppError } from "../errors";
import type { Actor } from "../auth/actor";
import { clientBonuses } from "../bonuses/service";
import { listProducts } from "../catalog/service";
import { getClient, listClients } from "../clients/service";
import { clientStats } from "../clients/stats";
import { today } from "../dates";
import type { Db } from "../db/client";
import type { AnswerSource } from "../db/schema";
import { listDeliveries } from "../deliveries/queries";
import { clientDebt, clientCommitted } from "../finance/ledger";
import { getOrder, listOrders } from "../orders/queries";
import { listReturns } from "../returns/queries";
import { listLots, listMovements } from "../stock/service";
import { getSettings } from "../settings/service";
import { debtors, slowProducts } from "./queries";

type Context = { db: Db; actor: Actor };
type Result = { data: unknown; source?: AnswerSource };
export type AssistantTool = { name: string; description: string; input: z.ZodObject; run: (ctx: Context, input: unknown) => Promise<Result> };

/** Сколько строк списка видит агент. Полное количество он получает отдельным числом. */
const LIMIT = 20;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const period = z.object({
  period: z.enum(PERIODS).describe("7d — последние 7 дней вместе с сегодняшним, 30d — последние 30 дней, month — с начала текущего месяца, custom — свои даты"),
  from: z.string().nullable().describe("Первый день для custom, вида 2026-12-01. Иначе null"),
  to: z.string().nullable().describe("Последний день для custom, вида 2026-12-31. Иначе null"),
});
const nothing = z.object({});
const product = z.object({ product: z.string().describe("Название или артикул товара либо его часть") });
const client = z.object({ client: z.string().describe("Имя клиента, салон или их часть") });

function tool<T extends z.ZodObject>(name: string, description: string, input: T, run: (ctx: Context, input: z.infer<T>) => Promise<Result>): AssistantTool {
  // Схему уже проверила модель, но сервер ей не доверяет и проверяет ещё раз.
  return { name, description, input, run: async (ctx, raw) => run(ctx, input.strict().parse(raw) as z.infer<T>) };
}

function toPeriod({ period: name, from, to }: z.infer<typeof period>): Period {
  const isValid = name !== "custom" || (from && to && DAY.test(from) && DAY.test(to) && from <= to && from <= today());
  const resolved = resolvePeriod({ period: name, from: from ?? undefined, to: to ?? undefined });
  // Иначе агент получил бы числа за другие дни и не заметил этого.
  if (!isValid || resolved.period !== name) throw new AppError(400, "invalid_value");
  return resolved;
}
const days = ({ from, to }: { from: string; to: string }) => ({ from: formatDay(from), to: formatDay(to) });
const range = ({ from, to }: Period) => `from=${from}&to=${to}`;
const home = (current: Period): AnswerSource => ({ page: "home", href: `/?period=custom&${range(current)}`, from: current.from, to: current.to });
const analytics = (current: Period, tab: "products" | "employees"): AnswerSource => ({ page: "analytics", href: `/analytics?tab=${tab}&period=custom&${range(current)}`, from: current.from, to: current.to });
const names = (row: { nameRu: string; nameUz: string }) => ({ product: row.nameRu, productUz: row.nameUz });
const day = (value: Date | string | null) => value && formatDay(value);
const query = (value: string) => encodeURIComponent(value);

const orderRow = (row: Awaited<ReturnType<typeof listOrders>>["items"][number]) => ({
  number: row.number,
  status: row.status,
  payment: row.payment,
  client: row.clientName,
  manager: row.ownerName,
  created: day(row.createdAt),
  total: row.total,
  leftToPay: Math.max(0, row.charged - row.received),
});
const orderFilter = { q: "", state: "all", page: 1 } as const;

async function findClient({ db, actor }: Context, name: string) {
  const { items, total } = await listClients(db, actor, { q: name.trim().slice(0, 100), state: "all", page: 1 });
  const exact = items.filter((item) => item.fullName.toLowerCase() === name.trim().toLowerCase());
  const [found] = items.length === 1 ? items : exact.length === 1 ? exact : [];
  return found ? { id: found.id } : { choice: { found: total, clients: items.slice(0, LIMIT).map(({ fullName, salon }) => ({ fullName, salon })) } };
}

async function findProducts({ db, actor }: Context, name: string) {
  return listProducts(db, actor, { q: name.trim().slice(0, 100), state: "active", page: 1 });
}

const stockRow = (row: Awaited<ReturnType<typeof listProducts>>["items"][number]) => ({
  ...names(row),
  sku: row.sku,
  onHand: row.onHand,
  reserved: row.reserved,
  inTransit: row.inTransit,
  available: row.available,
  minStock: row.minStock,
  expired: row.expired,
  nearestExpiry: day(row.nearestExpiry),
  price: row.salePrice,
});

export const ANALYTICS_TOOLS = [
  tool("get_revenue", "Выручка, возвраты, чистая выручка и средний чек за период и за предыдущий период той же длины. Для администратора ещё полученные деньги.", period, async ({ db, actor }, input) => {
    const current = toPeriod(input);
    const summary = await analyticsSummary(db, actor, current);
    const pick = (row: typeof summary.current) => ({
      revenue: row.revenue,
      returns: row.returns,
      netRevenue: row.netRevenue,
      deliveredOrders: row.deliveredOrders,
      averageOrder: row.averageOrder,
      deliveryFees: row.deliveryFees,
      ...("received" in row && { receivedMoney: row.received }),
    });
    return { data: { period: days(current), current: pick(summary.current), previousPeriod: days(current.previous), previous: pick(summary.previous), scope: actor.role === "admin" ? "вся компания" : "только заказы этого менеджера" }, source: home(current) };
  }),
  tool("get_profit", "Валовая прибыль компании за период и за предыдущий период. Доступна только администратору.", period, async ({ db, actor }, input) => {
    if (actor.role !== "admin") throw forbidden();
    const current = toPeriod(input);
    const summary = await analyticsSummary(db, actor, current);
    const profit = (row: typeof summary.current) => ("grossProfit" in row ? row.grossProfit : null);
    return { data: { period: days(current), grossProfit: profit(summary.current), netRevenue: summary.current.netRevenue, previousPeriod: days(current.previous), previousGrossProfit: profit(summary.previous) }, source: analytics(current, "products") };
  }),
  tool("get_order_stats", "Сколько заказов создано за период по статусам, сколько доставлено, сколько новых клиентов.", period, async ({ db, actor }, input) => {
    const current = toPeriod(input);
    const { orders, current: sold } = await analyticsSummary(db, actor, current);
    return { data: { period: days(current), createdByStatus: orders, delivered: sold.deliveredOrders, newClients: sold.newClients }, source: { page: "orders", href: `/orders?state=all&${range(current)}`, from: current.from, to: current.to } };
  }),
  tool("get_returns", "Возвраты, товар по которым приняли за период: количество, сумма и список.", period, async ({ db, actor }, input) => {
    const current = toPeriod(input);
    // Итог менеджера считается по его заказам, поэтому и список берётся по ним же.
    const owner = actor.role === "admin" ? undefined : actor.id;
    const [{ current: sold }, list] = await Promise.all([analyticsSummary(db, actor, current), listReturns(db, actor, { q: "", state: "completed", owner, from: current.from, to: current.to, page: 1 })]);
    return {
      data: { period: days(current), count: sold.returnsCount, sum: sold.returns, returns: list.items.slice(0, LIMIT).map((row) => ({ number: row.number, order: row.orderNumber, client: row.clientName, reason: row.reason })) },
      source: { page: "returns", href: `/returns?state=completed&${range(current)}${owner ? `&owner=${owner}` : ""}`, from: current.from, to: current.to },
    };
  }),
  tool("get_top_products", "Самые продаваемые товары за период: количество, сумма продаж, возвраты. Для администратора ещё прибыль.", period, async ({ db, actor }, input) => {
    const current = toPeriod(input);
    const rows = await productReport(db, actor, current);
    return {
      data: { period: days(current), productsSold: rows.length, top: rows.slice(0, LIMIT).map((row) => ({ ...names(row), sku: row.sku, quantity: row.quantity, sum: row.net, returnedQuantity: row.returnedQuantity, returnedSum: row.returnedNet, ...("profit" in row && { profit: row.profit }) })) },
      source: analytics(current, "products"),
    };
  }),
  tool("get_employee_performance", "Результаты сотрудников за период: созданные и доставленные заказы, выручка, возвраты. Менеджер получает только свои.", period, async ({ db, actor }, input) => {
    const current = toPeriod(input);
    if (actor.role === "admin") {
      const rows = await employeeReport(db, actor, current);
      return { data: { period: days(current), employees: rows.map(({ id: _, ...row }) => row) }, source: analytics(current, "employees") };
    }
    const { orders, current: sold } = await analyticsSummary(db, actor, current);
    const created = Object.values(orders).reduce((sum, value) => sum + value, 0);
    return {
      data: { period: days(current), note: "Показатели других сотрудников доступны администратору", own: { created, delivered: sold.deliveredOrders, revenue: sold.revenue, returns: sold.returns, averageOrder: sold.averageOrder } },
      source: home(current),
    };
  }),
];

const ORDER_STATES = ["active", "unpaid", "draft", "confirmed", "packing", "shipping", "delivered", "cancelled", "all"] as const;

export const ORDER_TOOLS = [
  tool(
    "find_orders",
    "Список заказов по состоянию, клиенту и дням. Возвращает общее количество и последние 20. Подходит и для вопросов о неоплаченных заказах: state unpaid.",
    z.object({
      state: z.enum(ORDER_STATES).describe("active — в работе, unpaid — все не оплаченные полностью, и отправленные, и ещё нет, all — все"),
      search: z.string().nullable().describe("Имя клиента, салон или номер заказа. Иначе null"),
      from: z.string().nullable().describe("С какого дня, вида 2026-12-01: для delivered — день доставки, для остальных — день создания. Иначе null"),
      to: z.string().nullable().describe("По какой день включительно. Иначе null"),
    }),
    async ({ db, actor }, input) => {
      if ([input.from, input.to].some((value) => value && !DAY.test(value))) throw new AppError(400, "invalid_value");
      const q = (input.search ?? "").trim().slice(0, 100);
      const [from, to] = [input.from ?? undefined, input.to ?? undefined];
      const { items, total } = await listOrders(db, actor, { q, state: input.state, from, to, page: 1 });
      const params = new URLSearchParams({ state: input.state, ...(q && { q }), ...(from && { from }), ...(to && { to }) });
      return { data: { total, shown: Math.min(LIMIT, items.length), orders: items.slice(0, LIMIT).map(orderRow) }, source: { page: "orders", href: `/orders?${params}`, from, to } };
    },
  ),
  tool("get_order", "Один заказ по номеру: состав, суммы, оплата, доставка.", z.object({ number: z.string().describe("Номер вида ORD-000123 или просто 123") }), async ({ db, actor }, input) => {
    const digits = input.number.replace(/\D/g, "");
    const { items } = await listOrders(db, actor, { ...orderFilter, q: digits.slice(0, 12) || "-" });
    const found = items.find((row) => Number(row.number.replace(/\D/g, "")) === Number(digits));
    if (!found) throw notFound();
    const order = await getOrder(db, actor, found.id);
    return {
      data: {
        ...orderRow(found),
        items: order.items.map((item) => ({ ...names(item), quantity: item.quantity, price: item.unitPrice, returned: item.returned })),
        discount: order.discountAmount,
        bonusSpent: order.bonusSpent,
        deliveryFee: order.deliveryFee,
        received: order.received,
        deliveries: order.deliveries.map((item) => ({ status: item.status, courier: item.courierName, planned: day(item.plannedOn), finished: day(item.finishedAt), failReason: item.failReason })),
      },
      source: { page: "order", href: `/orders/${found.id}` },
    };
  }),
  tool("get_order_debts", "Только долги: товар уже передан клиенту, а оплачено не всё. Это не все неоплаченные заказы: для них find_orders со state unpaid. overdue — только с просроченной оплатой.", z.object({ kind: z.enum(["debt", "overdue"]) }), async ({ db, actor }, { kind }) => {
    const [{ items, total }, { overdueDays }] = await Promise.all([listOrders(db, actor, { ...orderFilter, state: kind }), getSettings(db)]);
    return { data: { total, overdueAfterDays: overdueDays, orders: items.slice(0, LIMIT).map(orderRow) }, source: { page: "orders", href: `/orders?state=${kind}` } };
  }),
  tool("get_delivery_status", "Доставки на сегодня: в пути, просроченные, неудачные и заказы без курьера.", nothing, async ({ db, actor }) => {
    const plan = await listDeliveries(db, actor, { day: today() });
    const card = (row: (typeof plan.items)[number]) => ({ order: row.orderNumber, status: row.status, client: row.clientName, courier: row.courierName, planned: day(row.plannedOn), isLate: row.isOverdue, failReason: row.failReason });
    const late = plan.items.filter((row) => row.isOverdue);
    return {
      data: {
        today: formatDay(today()),
        counts: { today: plan.items.length, late: late.length, failed: plan.failed.length, withoutCourier: plan.waiting.length },
        late: late.slice(0, LIMIT).map(card),
        failed: plan.failed.slice(0, LIMIT).map(card),
        today_list: plan.items.filter((row) => !row.isOverdue).slice(0, LIMIT).map(card),
        withoutCourier: plan.waiting.slice(0, LIMIT).map((row) => ({ order: row.number, status: row.status, client: row.clientName })),
      },
      source: { page: "deliveries", href: "/deliveries" },
    };
  }),
];

export const CLIENT_TOOLS = [
  tool(
    "find_clients",
    "Список клиентов по имени или салону либо по состоянию. contact — пора связаться.",
    z.object({ search: z.string().nullable().describe("Имя, салон или специализация. Иначе null"), state: z.enum(["active", "contact", "archived", "all"]) }),
    async ({ db, actor }, input) => {
      const q = (input.search ?? "").trim().slice(0, 100);
      const { items, total } = await listClients(db, actor, { q, state: input.state, page: 1 });
      return {
        data: { total, clients: items.slice(0, LIMIT).map((row) => ({ fullName: row.fullName, salon: row.salon, specialization: row.specialization, manager: row.ownerName, lastPurchase: day(row.lastPurchaseAt), contactOn: day(row.nextContactOn) })) },
        source: { page: "clients", href: `/clients?state=${input.state}&q=${query(q)}` },
      };
    },
  ),
  tool("get_client_summary", "Покупки одного клиента: заказы, сумма, средний чек, последняя покупка, любимые товары, долг.", client, async (ctx, input) => {
    const { id, choice } = await findClient(ctx, input.client);
    if (!id) return { data: choice };
    const [card, stats, debt, committed] = await Promise.all([getClient(ctx.db, ctx.actor, id), clientStats(ctx.db, id), clientDebt(ctx.db, id), clientCommitted(ctx.db, id)]);
    return {
      data: {
        fullName: card.fullName,
        salon: card.salon,
        manager: card.ownerName,
        clientSince: day(card.createdAt),
        deliveredOrders: stats.orders,
        purchases: stats.purchases,
        averageOrder: stats.averageOrder,
        lastPurchase: day(stats.lastPurchaseAt),
        isInactive: stats.isInactive,
        favourites: stats.favourites.map((item) => ({ ...names(item), quantity: item.quantity })),
        debt,
        creditLimit: card.creditLimit,
        creditFree: Math.max(0, card.creditLimit - debt - committed),
      },
      source: { page: "client", href: `/clients/${id}` },
    };
  }),
  tool("get_inactive_clients", "Клиенты, которые давно не покупали, с датой последней покупки. Сначала те, кто не покупал дольше всех.", nothing, async ({ db, actor }) => {
    const [{ items, total }, { inactiveDays }] = await Promise.all([listClients(db, actor, { q: "", state: "inactive", page: 1 }), getSettings(db)]);
    return {
      data: { total, withoutPurchasesDays: inactiveDays, clients: items.slice(0, LIMIT).map((row) => ({ fullName: row.fullName, salon: row.salon, manager: row.ownerName, lastPurchase: day(row.lastPurchaseAt) })) },
      source: { page: "clients", href: "/clients?state=inactive" },
    };
  }),
  tool("get_debtors", "Кто должен деньги: сумма долга и просрочки по каждому клиенту, сначала самые большие долги, и общий итог.", nothing, async ({ db, actor }) => {
    const { rows, ...totals } = await debtors(db, actor);
    return { data: { ...totals, debtors: rows.slice(0, LIMIT) }, source: actor.role === "admin" ? { page: "debts", href: "/finance/debts" } : { page: "orders", href: "/orders?state=debt" } };
  }),
  tool("get_bonus_balance", "Сколько баллов у клиента. Один балл равен одному суму.", client, async (ctx, input) => {
    const { id, choice } = await findClient(ctx, input.client);
    if (!id) return { data: choice };
    const [card, bonuses] = await Promise.all([getClient(ctx.db, ctx.actor, id), clientBonuses(ctx.db, ctx.actor, id)]);
    return { data: { fullName: card.fullName, balance: bonuses.balance }, source: { page: "client", href: `/clients/${id}` } };
  }),
];

export const STOCK_TOOLS = [
  tool("get_stock", "Остаток товара: на складе (onHand), в резерве, доступно, в пути у курьеров (inTransit, в onHand не входит), минимум, ближайший срок.", product, async (ctx, input) => {
    const { items, total } = await findProducts(ctx, input.product);
    const [only] = items;
    return {
      data: { total, products: items.slice(0, LIMIT).map(stockRow) },
      source: total === 1 && only ? { page: "product", href: `/inventory/${only.id}` } : { page: "inventory", href: `/inventory?q=${query(input.product)}` },
    };
  }),
  tool("get_low_stock", "Товары, которых осталось не больше минимума.", nothing, async ({ db, actor }) => {
    const { items, total } = await listProducts(db, actor, { q: "", state: "low", page: 1 });
    return { data: { total, products: items.map(stockRow) }, source: { page: "inventory", href: "/inventory?state=low" } };
  }),
  tool("get_expiring_stock", "Партии с истёкшим и скоро истекающим сроком годности: товар, количество, дата.", nothing, async ({ db, actor }) => {
    const [lots, settings] = await Promise.all([listLots(db, actor, { state: "attention" }), getSettings(db)]);
    if (!settings.expiryTracking) return { data: { note: "Учёт сроков годности выключен в настройках" } };
    return {
      data: { warningDays: settings.expiryWarningDays, total: lots.length, lots: lots.slice(0, 40).map((lot) => ({ ...names(lot), sku: lot.sku, lot: lot.lotNumber, quantity: lot.remaining, expiresOn: day(lot.expiresOn), state: lot.state })) },
      source: { page: "inventory", href: "/inventory/expiry" },
    };
  }),
  tool("get_stock_movements", "Последние движения одного товара: приходы, резервы, выдача курьеру (shipment), продажи (sale), возвраты и списания.", product, async (ctx, input) => {
    const { items, total } = await findProducts(ctx, input.product);
    const [only] = items;
    if (total !== 1 || !only) return { data: { found: total, products: items.slice(0, LIMIT).map((row) => ({ ...names(row), sku: row.sku })) } };
    const { items: moves } = await listMovements(ctx.db, ctx.actor, only.id, { page: 1 });
    return {
      data: { ...names(only), available: only.available, movements: moves.slice(0, LIMIT).map((move) => ({ type: move.type, quantity: move.onHandDelta, reserved: move.reservedDelta, inTransit: move.inTransitDelta, date: day(move.createdAt), order: move.orderNumber, receipt: move.receiptNumber })) },
      source: { page: "product", href: `/inventory/${only.id}` },
    };
  }),
  tool("get_slow_products", "Товары, которые лежат на складе и плохо продаются: сколько доставлено клиентам за выбранное число дней и сколько осталось.", z.object({ days: z.enum(["30", "60", "90"]) }), async ({ db, actor }, input) => {
    const rows = await slowProducts(db, actor, Number(input.days));
    return { data: { lastDays: Number(input.days), total: rows.length, products: rows.slice(0, LIMIT).map(({ id: _, ...row }) => row) }, source: { page: "inventory", href: "/inventory" } };
  }),
];
