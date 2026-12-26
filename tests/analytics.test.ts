import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { bucketsOf, resolvePeriod } from "@/server/analytics/period";
import { productMix, wholePercents } from "@/server/analytics/service";
import { addDays, today } from "@/server/dates";
import { orders } from "@/server/db/schema";
import { call } from "./helpers";
import { item as stockItem } from "./inventory-helpers";
import { createShop } from "./order-helpers";

async function createSales() {
  const shop = await createShop({ stockA: 50, stockB: 50 });
  const { admin, manager } = shop.session;
  const foreignClient = await shop.addClient({ ownerId: shop.admin.id });
  /** Доставленный и оплаченный заказ. `day` и `time` — когда его доставили, по Ташкенту. */
  async function sell(items: object[], { extra = {}, day = today(), time = "12:00:00", session = manager } = {}) {
    const { id } = await shop.must(call(session, "POST", "/orders", shop.form({ items, ...extra })));
    await shop.must(shop.act(id, "confirm", {}, session));
    await shop.must(call(session, "POST", `/orders/${id}/payments`, { amount: (await shop.order(id)).total, method: "bank_transfer" }));
    for (const action of ["pack", "ship"]) await shop.must(shop.act(id, action, {}, session));
    await shop.must(shop.complete(id));
    if (day !== today() || time !== "12:00:00") await shop.db.update(orders).set({ deliveredAt: new Date(`${day}T${time}+05:00`) }).where(eq(orders.id, id));
    return id as string;
  }
  async function giveBack(orderId: string, good: number, damaged = 0) {
    const { items } = await shop.order(orderId);
    const { id } = await shop.must(call(admin, "POST", "/returns", { orderId, reason: "damaged", items: [{ orderItemId: items[0].id, quantity: good + damaged }] }));
    await shop.must(call(admin, "POST", `/returns/${id}/approve`, {}));
    const card = (await call(admin, "GET", `/returns/${id}`)).data;
    await shop.must(call(admin, "POST", `/returns/${id}/complete`, { items: [{ id: card.items[0].id, good, damaged }] }));
  }
  const report = async (name: string, query = "period=today", session = admin) => (await call(session, "GET", `/analytics/${name}?${query}`)).data;
  return { ...shop, foreignClient, sell, giveBack, report };
}

test("показатели совпадают с ручным расчётом: выручка, доставка, возврат, прибыль, средний чек", async () => {
  const shop = await createSales();
  const { a, b } = shop;
  // А: цена 200 000, себестоимость 100 000. Б: 400 000 и 250 000.
  const first = await shop.sell([{ productId: a, quantity: 3 }], { extra: { deliveryFee: 30_000 } });
  await shop.sell([{ productId: b, quantity: 1 }]);
  await shop.giveBack(first, 1, 1);
  const { current, debt } = await shop.report("summary");
  expect(current).toMatchObject({
    revenue: 1_000_000,
    deliveryFees: 30_000,
    deliveredOrders: 2,
    averageOrder: 500_000,
    returns: 400_000,
    returnsCount: 1,
    netRevenue: 600_000,
    received: 1_030_000,
    // 600 000 − (300 000 + 250 000) + 100 000 за вернувшуюся на склад единицу.
    grossProfit: 150_000,
    newClients: 2,
    newBuyers: 1,
  });
  expect(debt).toEqual({ total: 0, overdue: 0 });

  const { items } = await shop.report("products");
  expect(items).toEqual([
    expect.objectContaining({ productId: a, quantity: 3, net: 600_000, returnedQuantity: 2, returnedNet: 400_000, profit: 0 }),
    expect.objectContaining({ productId: b, quantity: 1, net: 400_000, returnedQuantity: 0, profit: 150_000 }),
  ]);
  expect(items.reduce((sum: number, row: any) => sum + row.profit, 0)).toBe(current.grossProfit);
});

test("граница суток по Ташкенту, предыдущий период той же длины", async () => {
  const shop = await createSales();
  const yesterday = addDays(today(), -1);
  const item = [{ productId: shop.a, quantity: 1 }];
  await shop.sell(item, { day: yesterday, time: "23:59:59" });
  await shop.sell(item, { day: today(), time: "00:00:00" });
  await shop.sell(item, { day: addDays(today(), -7), time: "10:00:00" });
  const revenue = async (query: string) => {
    const { current, previous } = await shop.report("summary", query);
    return [current.revenue, previous.revenue];
  };
  expect(await revenue("period=today")).toEqual([200_000, 200_000]);
  expect(await revenue("period=yesterday")).toEqual([200_000, 0]);
  expect(await revenue("period=7d")).toEqual([400_000, 200_000]);
  expect(await revenue(`period=custom&from=${addDays(today(), -7)}&to=${yesterday}`)).toEqual([400_000, 0]);

  const { chart, period } = await shop.report("summary", "period=7d");
  expect(chart.points).toHaveLength(7);
  expect(chart.points.slice(-2).map((point: any) => point.value)).toEqual([200_000, 200_000]);
  // Список за тот же день открывает те же заказы.
  const list = (await call(shop.session.admin, "GET", `/orders?state=delivered&from=${yesterday}&to=${yesterday}`)).data;
  expect(list.total).toBe(1);
  expect(period).toMatchObject({ days: 7, to: today() });
});

test("менеджер видит только свои показатели, без прибыли и сравнения сотрудников", async () => {
  const shop = await createSales();
  const { admin, manager, courier } = shop.session;
  await shop.sell([{ productId: shop.a, quantity: 1 }]);
  await shop.sell([{ productId: shop.b, quantity: 2 }], { extra: { clientId: shop.foreignClient }, session: admin });
  const own = await shop.report("summary", "period=today", manager);
  expect(own.current).toMatchObject({ revenue: 200_000, deliveredOrders: 1, newClients: 1 });
  expect(own.current).not.toHaveProperty("grossProfit");
  expect(own.current).not.toHaveProperty("received");
  const { items } = await shop.report("products", "period=today", manager);
  expect(items).toHaveLength(1);
  expect(items[0]).not.toHaveProperty("profit");
  expect((await shop.report("clients", "period=today", manager)).top.map((row: any) => row.id)).toEqual([shop.clientId]);
  expect(JSON.stringify(await shop.report("stock", "", manager))).not.toContain("value");
  expect((await call(manager, "GET", "/analytics/employees")).status).toBe(403);
  for (const name of ["summary", "products", "employees", "clients", "stock"]) expect((await call(courier, "GET", `/analytics/${name}`)).status).toBe(403);

  const people = (await shop.report("employees")).items;
  expect(people.map(({ fullName, revenue, delivered }: any) => [fullName, revenue, delivered])).toEqual([["Тест Админ", 800_000, 1], ["Тест Менеджер", 200_000, 1]]);
});

test("«пирог»: доли категорий сходятся с выручкой, лидеры идут по штукам, менеджер видит только свои продажи", async () => {
  const shop = await createSales();
  const { admin } = shop.session;
  const serums = (await shop.must(call(admin, "POST", "/categories", { nameRu: "Сыворотки", nameUz: "Зардоблар" }))).id;
  await shop.must(call(admin, "PATCH", `/products/${shop.b}`, { categoryId: serums }));
  await shop.sell([{ productId: shop.a, quantity: 3 }]);
  await shop.sell([{ productId: shop.b, quantity: 2 }], { extra: { clientId: shop.foreignClient }, session: admin });
  const period = resolvePeriod({ period: "today" });

  const all = await productMix(shop.db, shop.admin, period);
  // Б: 2 × 400 000, А: 3 × 200 000. В деньгах впереди Б, в штуках — А.
  expect(all.sections.map(({ nameRu, net, percent, leaders }) => [nameRu, net, percent, leaders.map((row) => row.id)])).toEqual([["Сыворотки", 800_000, 57, [shop.b]], ["Пилинги", 600_000, 43, [shop.a]]]);
  expect(all.leaders.map((row) => [row.id, row.quantity])).toEqual([[shop.a, 3], [shop.b, 2]]);
  expect(all.quantity).toBe(5);
  expect(all.sections.reduce((sum, row) => sum + row.net, 0)).toBe((await shop.report("summary")).current.revenue);

  const own = await productMix(shop.db, shop.manager, period);
  expect(own.sections.map((row) => [row.id, row.percent])).toEqual([[shop.categoryId, 100]]);
  // Цвет категории не зависит от того, чьи это продажи и за какие дни.
  expect(own.sections[0]!.tone).toBe(all.sections[1]!.tone);
  await expect(productMix(shop.db, shop.courier, period)).rejects.toThrow();
});

test("«пирог»: проценты в сумме дают 100, лишние категории собираются в «Остальные»", async () => {
  expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
  expect(wholePercents([])).toEqual([]);
  expect(wholePercents([0, 0])).toEqual([0, 0]);
  const shop = await createSales();
  const { admin } = shop.session;
  const items = [];
  for (let index = 1; index <= 7; index++) {
    const categoryId = (await shop.must(call(admin, "POST", "/categories", { nameRu: `Раздел ${index}`, nameUz: `Бўлим ${index}` }))).id;
    const id = await shop.addProduct(`M-${index}`, { categoryId, salePrice: index * 10_000 });
    expect((await shop.receive([stockItem(id, 5, 1_000)])).status).toBe(201);
    items.push({ productId: id, quantity: 1 });
  }
  await shop.sell(items);
  const { sections } = await productMix(shop.db, shop.admin, resolvePeriod({ period: "today" }));
  expect(sections.map((row) => [row.id === null, row.net])).toEqual([[false, 70_000], [false, 60_000], [false, 50_000], [false, 40_000], [false, 30_000], [true, 30_000]]);
  expect(sections.reduce((sum, row) => sum + row.percent, 0)).toBe(100);
  expect(new Set(sections.map((row) => row.tone)).size).toBe(6);
  expect(sections.at(-1)!.leaders).toHaveLength(2);
});

test("склад и долг считаются на сейчас", async () => {
  const shop = await createSales();
  const stock = await shop.report("stock");
  expect(stock).toMatchObject({ quantity: 100, low: 0, expired: 0, value: 50 * 100_000 + 50 * 250_000 });
});

test("период: неверный свой период заменяется, недели и месяцы покрывают его без пропусков", () => {
  expect(resolvePeriod({ period: "custom", from: "2026-02-10", to: "2026-02-01" }).period).toBe("30d");
  expect(resolvePeriod({ period: "custom", from: "2026-02-01", to: "2026-02-10" })).toMatchObject({ days: 10, previous: { from: "2026-01-22", to: "2026-01-31" } });
  const weeks = bucketsOf({ from: "2026-02-04", to: "2026-02-17" }, "week");
  expect(weeks.map(({ from, to, key }) => [key, from, to])).toEqual([
    ["2026-02-02", "2026-02-04", "2026-02-08"],
    ["2026-02-09", "2026-02-09", "2026-02-15"],
    ["2026-02-16", "2026-02-16", "2026-02-17"],
  ]);
  const months = bucketsOf({ from: "2026-01-31", to: "2026-03-01" }, "month");
  expect(months.map(({ from, to }) => [from, to])).toEqual([["2026-01-31", "2026-01-31"], ["2026-02-01", "2026-02-28"], ["2026-03-01", "2026-03-01"]]);
});

test("список по ссылке с показателя содержит ровно столько записей, сколько в показателе", async () => {
  const shop = await createSales();
  const { admin, manager } = shop.session;
  await shop.sell([{ productId: shop.a, quantity: 1 }]);
  // Заказ с остатком, который ещё не долг: товар клиенту не передан.
  await shop.confirmed();
  const inDebt = await shop.addClient({ creditLimit: 1_000_000 });
  const debtOrder = await shop.packed({ clientId: inDebt, paymentPlan: "credit" });
  await shop.must(shop.act(debtOrder, "ship"));
  await shop.must(shop.complete(debtOrder));
  await shop.must(call(admin, "PATCH", `/clients/${await shop.addClient()}`, { status: "archived", version: 1 }));

  const total = async (path: string, session = manager) => (await call(session, "GET", path)).data.total as number;
  const range = `from=${today()}&to=${today()}`;
  const mine = await shop.report("summary", "period=today", manager);
  expect(await total("/orders?state=unpaid")).toBe(2);
  expect(await total("/orders?state=debt")).toBe(1);
  expect(mine.debt).toMatchObject({ total: 200_000 });
  expect(await total("/orders?state=overdue")).toBe(0);
  await shop.db.update(orders).set({ deliveredAt: new Date(Date.now() - 60 * 86_400_000) }).where(eq(orders.id, debtOrder));
  expect(await total("/orders?state=overdue")).toBe(1);
  expect(await total(`/orders?state=delivered&by=created&${range}`)).toBe(2);
  expect(await total(`/orders?state=delivered&${range}`)).toBe(1);
  expect(await total(`/clients?state=all&${range}`, admin)).toBe((await shop.report("summary")).current.newClients);
});
