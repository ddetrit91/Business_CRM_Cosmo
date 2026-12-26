import { inflateRawSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { addDays, startOfDay, today } from "@/server/dates";
import { auditLog, clients, deliveries, jobRuns, notifications, orders, products } from "@/server/db/schema";
import { buildWorkbook, columnName } from "@/server/reports/xlsx";
import { sendMorningSummary } from "@/server/summary/service";
import { call } from "./helpers";
import { createShop } from "./order-helpers";

/** Читает архив по оглавлению, как это делает Excel. */
function unzip(file: Buffer) {
  const end = file.lastIndexOf("PK\x05\x06");
  let at = file.readUInt32LE(end + 16);
  const files: Record<string, string> = {};
  for (let left = file.readUInt16LE(end + 10); left > 0; left--) {
    const nameLength = file.readUInt16LE(at + 28);
    const name = file.toString("utf8", at + 46, at + 46 + nameLength);
    const local = file.readUInt32LE(at + 42);
    const start = local + 30 + file.readUInt16LE(local + 26);
    files[name] = inflateRawSync(file.subarray(start, start + file.readUInt32LE(at + 20))).toString("utf8");
    at += 46 + nameLength;
  }
  return files;
}

/** Строки листа: текст — строкой, числа — числом. */
function rowsOf(file: Buffer, sheet = 1) {
  const xml = unzip(file)[`xl/worksheets/sheet${sheet}.xml`]!;
  return [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map(([, row]) =>
    Object.fromEntries([...row!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)].map(([, column, cell]) => [column, cell!.match(/<t [^>]*>(.*?)<\/t>/s)?.[1] ?? Number(cell!.match(/<v>(.*?)<\/v>/)![1])])),
  );
}

async function createSales() {
  const shop = await createShop({ stockA: 50, stockB: 50 });
  const { admin, manager } = shop.session;
  async function sell(quantity: number, { paid = true, session = manager, extra = {} } = {}) {
    const { id } = await shop.must(call(session, "POST", "/orders", shop.form({ items: [{ productId: shop.a, quantity }], ...extra })));
    await shop.must(shop.act(id, "confirm", {}, session));
    if (paid) await shop.must(call(session, "POST", `/orders/${id}/payments`, { amount: (await shop.order(id)).total, method: "bank_transfer" }));
    for (const action of ["pack", "ship"]) await shop.must(shop.act(id, action, {}, session));
    await shop.must(shop.complete(id));
    return id as string;
  }
  const download = async (name: string, query = "period=today", session = admin) => {
    const result = await call(session, "GET", `/reports/${name}?${query}`);
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    return result.data as Buffer;
  };
  return { ...shop, sell, download };
}

test("книга: текст остаётся текстом, даты и суммы — числами, итог — формулой", () => {
  const file = buildWorkbook(
    [{
      name: "Отчёт: май/июнь",
      title: "Проверка",
      columns: [{ title: "Имя" }, { title: "Сумма", kind: "number", total: true }, { title: "День", kind: "day" }, { title: "Время", kind: "moment" }],
      rows: [["=1+1 <b>&\u0000\"Ўқ\"", 1_500_000, "2026-12-23", new Date("2026-12-22T19:30:00Z")], ["Б", -500_000, null, null]],
    }],
    "Итого",
  );
  const xml = unzip(file)["xl/worksheets/sheet1.xml"]!;
  expect(xml).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt;&amp;&quot;Ўқ&quot;</t>');
  expect(xml).toContain("<f>SUM(B3:B4)</f><v>1000000</v>");
  expect(unzip(file)["xl/workbook.xml"]).toContain('name="Отчёт  май июнь"');
  // 23.12.2026 — 46379-й день Excel, 19:30 UTC — это 00:30 следующего дня в Ташкенте.
  expect(rowsOf(file)[2]).toMatchObject({ B: 1_500_000, C: 46_379 });
  expect(rowsOf(file)[2]!.D).toBeCloseTo(46_379 + 0.5 / 24, 6);
  expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
});

test("числа в файле те же, что на экране, прибыль и стоимость только у администратора", async () => {
  const shop = await createSales();
  const { admin, manager } = shop.session;
  await shop.sell(3);
  const { items } = (await call(admin, "GET", "/analytics/products?period=today")).data;
  const rows = rowsOf(await shop.download("products"));
  expect(rows[2]).toMatchObject({ C: items[0].quantity, D: items[0].net, G: items[0].profit });
  expect(rows.at(-1)).toMatchObject({ A: "Итого", D: items[0].net });
  expect(rowsOf(await shop.download("products", "period=today", manager))[1]).not.toHaveProperty("G");

  const { current } = (await call(admin, "GET", "/analytics/summary?period=today")).data;
  const summary = rowsOf(await shop.download("summary"));
  expect(summary.find((row) => row.A === "Выручка, сум")).toMatchObject({ B: current.revenue, C: 0 });
  expect(summary.find((row) => row.A === "Валовая прибыль")).toMatchObject({ B: current.grossProfit });
  const own = rowsOf(await shop.download("summary", "period=today", manager)).map((row) => row.A);
  expect(own).toContain("Мои продажи, сум");
  expect(own).not.toContain("Валовая прибыль");
  expect(own).not.toContain("Получено денег");

  // Одна штука в пути. Новое поступление дороже, но её стоимость не меняет.
  const trip = await shop.packed({ paymentPlan: "cash_on_delivery" });
  await shop.must(shop.act(trip, "ship"));
  const before = (await call(admin, "GET", "/analytics/stock")).data;
  await shop.must(shop.receive([{ productId: shop.a, quantity: 10, unitCost: 1_000_000, expiresOn: addDays(today(), 100) }]));
  const stock = (await call(admin, "GET", "/analytics/stock")).data;
  expect(stock.inTransit).toBe(1);
  expect(Math.abs(stock.value - before.value - 10_000_000)).toBeLessThan(1_000);
  const byProduct = rowsOf(await shop.download("stock", ""));
  expect(byProduct.at(-1)).toMatchObject({ D: stock.quantity, G: stock.inTransit, K: stock.value });
  expect(rowsOf(await shop.download("stock", ""), 2).at(-1)).toMatchObject({ B: stock.quantity, C: stock.inTransit, E: stock.value });
  expect(byProduct[1]).toHaveProperty("K");
  expect(rowsOf(await shop.download("stock", "", manager))[1]).not.toHaveProperty("K");
});

test("в файл попадают все строки, а не страница экрана", async () => {
  const shop = await createSales();
  const { categoryId } = (await shop.db.select().from(products))[0]!;
  await shop.db.insert(products).values(Array.from({ length: 35 }, (_, index) => ({ sku: `MANY-${index}`, nameRu: `Товар ${index}`, nameUz: `Маҳсулот ${index}`, categoryId, salePrice: 1000 })));
  await shop.db.execute("insert into stock_levels (product_id) select id from products on conflict do nothing");
  const all = await shop.db.select().from(products).where(eq(products.status, "active"));
  // Название, заголовки и итог.
  expect(rowsOf(await shop.download("stock", ""))).toHaveLength(all.length + 3);
});

test("права: курьеру и менеджеру чужие отчёты закрыты, выгрузка остаётся в журнале", async () => {
  const shop = await createSales();
  const { admin, manager, courier } = shop.session;
  await shop.sell(1);
  for (const name of ["employees", "transactions", "debts"]) expect((await call(manager, "GET", `/reports/${name}`)).status, name).toBe(403);
  for (const name of ["summary", "products", "clients", "employees", "stock", "transactions", "debts"]) expect((await call(courier, "GET", `/reports/${name}`)).status, name).toBe(403);
  expect((await call(undefined, "GET", "/reports/products")).status).toBe(401);
  for (const name of ["unknown", "toString"]) expect((await call(admin, "GET", `/reports/${name}`)).status).toBe(404);
  expect(await shop.db.select().from(auditLog).where(eq(auditLog.action, "report_exported"))).toEqual([]);

  const result = await call(admin, "GET", "/reports/transactions?type=payment");
  expect(result.headers.get("content-disposition")).toContain(encodeURIComponent("Операции"));
  const rows = rowsOf(result.data);
  expect(rows).toHaveLength(4);
  expect(rows[2]).toMatchObject({ B: "Оплата", F: 200_000 });
  const [entry] = await shop.db.select().from(auditLog).where(eq(auditLog.action, "report_exported"));
  expect(entry).toMatchObject({ actorId: shop.admin.id, entityName: "transactions", after: { reportFilter: "filters.payment" } });
  // Менеджер видит в клиентах только свои продажи.
  expect(rowsOf(await shop.download("clients", "period=today", manager)).at(-1)).toMatchObject({ C: 1, D: 200_000 });
  await shop.download("employees");
});

test("сводка: вчерашняя выручка, просроченный долг, опоздание и низкий остаток", async () => {
  const shop = await createSales();
  const { admin, manager, courier } = shop.session;
  const yesterday = addDays(today(), -1);
  await shop.db.update(clients).set({ creditLimit: 10_000_000 });
  const sold = await shop.sell(2);
  await shop.db.update(orders).set({ deliveredAt: startOfDay(yesterday) }).where(eq(orders.id, sold));
  const owed = await shop.sell(1, { paid: false, extra: { paymentPlan: "credit" } });
  await shop.db.update(orders).set({ deliveredAt: startOfDay(addDays(today(), -60)) }).where(eq(orders.id, owed));
  const late = await shop.packed({ paymentPlan: "cash_on_delivery" });
  const { id: deliveryId } = await shop.must(call(manager, "POST", "/deliveries", { orderId: late, courierId: shop.courier.id, plannedOn: today() }));
  await shop.db.update(deliveries).set({ plannedOn: yesterday }).where(eq(deliveries.id, deliveryId));
  await shop.db.update(products).set({ minStock: 1000 }).where(eq(products.id, shop.a));

  const { status, data } = await call(admin, "GET", "/summary");
  expect(status).toBe(200);
  expect(data.sales.current).toMatchObject({ revenue: 400_000, deliveredOrders: 1 });
  expect(data.debts).toMatchObject({ total: 200_000, overdue: 200_000, overdueOrders: 1, oldest: [expect.objectContaining({ id: owed })] });
  expect(data.late).toMatchObject({ late: 1, failed: 0, deliveries: [expect.objectContaining({ id: deliveryId })] });
  expect(data.ending).toMatchObject({ low: 1, products: [expect.objectContaining({ id: shop.a })] });
  for (const session of [manager, courier]) expect((await call(session, "GET", "/summary")).status).toBe(403);
});

test("уведомление о сводке: после восьми утра, один раз в день и только администратору", async () => {
  const shop = await createSales();
  const at = (hour: number) => new Date(startOfDay(today()).getTime() + hour * 3_600_000);
  const sent = () => shop.db.select().from(notifications).where(eq(notifications.type, "morning_summary"));
  await shop.db.update(jobRuns).set({ ranAt: at(-16) }).where(eq(jobRuns.name, "morning"));
  // Вчерашняя осталась непрочитанной.
  await shop.db.insert(notifications).values({ employeeId: shop.admin.id, type: "morning_summary", params: {}, href: "/summary", eventKey: `morning:${addDays(today(), -1)}` });

  await sendMorningSummary(shop.db, at(7.9));
  expect(await sent()).toHaveLength(1);
  await sendMorningSummary(shop.db, at(8));
  await sendMorningSummary(shop.db, at(8.1));
  await sendMorningSummary(shop.db, at(20));
  const rows = await sent();
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.employeeId === shop.admin.id)).toBe(true);
  expect(rows.filter((row) => row.readAt === null)).toEqual([expect.objectContaining({ eventKey: `morning:${today()}`, href: "/summary", params: expect.objectContaining({ day: today(), revenue: 0, late: 0 }) })]);
});
