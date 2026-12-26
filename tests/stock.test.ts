import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { today } from "@/server/dates";
import { stockLevels, stockLots, stockMovements } from "@/server/db/schema";
import { averageCost } from "@/server/stock/levels";
import { api, call } from "./helpers";
import { createInventory, inDays, item } from "./inventory-helpers";

let ctx: Awaited<ReturnType<typeof createInventory>>;
let admin: string;
let manager: string;
beforeEach(async () => {
  ctx = await createInventory();
  ({ admin, manager } = ctx.session);
});

const { addProduct, receive, card, lotsOf } = {
  addProduct: (...args: Parameters<typeof ctx.addProduct>) => ctx.addProduct(...args),
  receive: (...args: Parameters<typeof ctx.receive>) => ctx.receive(...args),
  card: (id: string) => ctx.card(id),
  lotsOf: (id: string) => ctx.lotsOf(id),
};

const reserve = (productId: string, reserved: number) => ctx.db.update(stockLevels).set({ reserved }).where(eq(stockLevels.productId, productId));

/** Итог, партии и история обязаны совпадать после любого действия. */
async function expectConsistent() {
  const { rows } = (await ctx.db.execute(sql`
    select l.product_id from stock_levels l
    where l.on_hand <> (select coalesce(sum(remaining), 0) from stock_lots where product_id = l.product_id)
       or l.on_hand <> (select coalesce(sum(on_hand_delta), 0) from stock_movements where product_id = l.product_id)`)) as unknown as { rows: unknown[] };
  expect(rows).toEqual([]);
}

test("поступление меняет остаток, партии, историю и среднюю себестоимость", async () => {
  const id = await addProduct("PL-1");
  expect((await receive([item(id, 10, 100_000)])).data.number).toBe("RCV-000001");
  await receive([item(id, 5, 130_000), item(id, 5, 140_001)]);
  // 10 × 100 000 → +5 × 130 000 = 110 000 → +5 × 140 001 = 117 500,25 → вниз
  expect(await card(id)).toMatchObject({ onHand: 20, reserved: 0, available: 20, averageCost: 117_500 });
  expect(await lotsOf(id)).toHaveLength(3);
  expect((await call(manager, "GET", `/products/${id}/movements`)).data.items.map((row: { onHandDelta: number }) => row.onHandDelta)).toEqual([5, 5, 10]);
  expect((await call(admin, "GET", "/stock/receipts")).data.items[0]).toMatchObject({ number: "RCV-000002", quantity: 10, total: 1_350_005 });
  await expectConsistent();
  expect(averageCost(1_000_000, 9_999_999_999, 1, 9_999_999_999)).toBe(9_999_999_999);
});

test("ошибка в одной строке отменяет всё поступление", async () => {
  const [good, bad, archived] = [await addProduct("PL-1"), await addProduct("PL-2"), await addProduct("PL-3")];
  await call(admin, "PATCH", `/products/${archived}`, { status: "archived" });
  const { status, data } = await receive([item(good, 10), { ...item(bad, 1), expiresOn: null }, item(bad, 1, 1, -1), item(archived, 1)]);
  expect(status).toBe(400);
  expect(Object.keys(data.fields).sort()).toEqual(["items.1.expiresOn", "items.2.expiresOn", "items.3.productId"]);
  expect((await receive([item(good, 0)])).data.fields).toHaveProperty(["items.0.quantity"]);
  expect((await receive([])).status).toBe(400);
  expect((await receive([item(good, 1)], undefined, { receivedOn: inDays(1) })).data.fields).toHaveProperty("receivedOn");
  expect(await card(good)).toMatchObject({ onHand: 0, averageCost: 0 });
  expect(await ctx.db.select().from(stockMovements)).toHaveLength(0);
});

test("повтор с тем же ключом не проводит поступление дважды", async () => {
  const id = await addProduct("PL-1");
  const [first, second] = await Promise.all([receive([item(id, 10)], "same"), receive([item(id, 10)], "same")]);
  expect(second.data).toEqual(first.data);
  expect((await receive([item(id, 11)], "same")).status).toBe(409);
  expect((await receive([item(id, 1)], "")).status).toBe(400);
  expect((await card(id)).onHand).toBe(10);

  // После отказа тот же ключ можно использовать снова: ничего ещё не выполнено.
  expect((await receive([item(id, 1, 1, -5)], "retry")).status).toBe(400);
  expect((await receive([item(id, 1)], "retry")).status).toBe(201);
});

test("списание и корректировка меняют партию и не трогают обещанное по заказам", async () => {
  const id = await addProduct("PL-1");
  await receive([item(id, 10)]);
  await reserve(id, 6);
  const [lot] = await lotsOf(id);
  const off = (body: object, key?: string) => call(admin, "POST", "/stock/write-offs", { lotId: lot.id, reason: "damaged", ...body }, key);
  const fix = (body: object) => call(admin, "POST", "/stock/adjustments", { lotId: lot.id, comment: "пересчёт", ...body });

  expect((await off({ quantity: 11 })).data.fields.quantity).toContain("10");
  expect((await off({ quantity: 5 })).data.fields.quantity).toContain("4");
  expect((await off({ quantity: 1, reason: "other" })).data.fields).toHaveProperty("comment");
  expect((await off({ quantity: 3 }, "off")).status).toBe(201);
  expect((await off({ quantity: 3 }, "off")).status).toBe(201);
  expect(await card(id)).toMatchObject({ onHand: 7, reserved: 6, available: 1 });

  expect((await fix({ expected: 10, actual: 8 })).status).toBe(409);
  expect((await fix({ expected: 7, actual: 7 })).data.fields).toHaveProperty("actual");
  expect((await fix({ expected: 7, actual: 5 })).data.fields.actual).toContain("1");
  expect((await fix({ expected: 7, actual: 9 })).status).toBe(201);
  expect(await card(id)).toMatchObject({ onHand: 9, available: 3 });
  await expectConsistent();

  const { items } = await (await api.audit(admin)).json();
  expect(items.map((row: { action: string }) => row.action)).toEqual(expect.arrayContaining(["stock_written_off", "stock_adjusted"]));
});

test("два списания последнего товара одновременно: проходит одно", async () => {
  const id = await addProduct("PL-1");
  await receive([item(id, 1)]);
  const [lot] = await lotsOf(id);
  const results = await Promise.all([1, 2].map(() => call(admin, "POST", "/stock/write-offs", { lotId: lot.id, quantity: 1, reason: "lost" })));
  expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
  await expectConsistent();
});

test("просроченная партия не продаётся, но остаётся на складе; настройка это отключает", async () => {
  const id = await addProduct("PL-1");
  await receive([item(id, 4, 100_000, 0), item(id, 6, 100_000, 200)]);
  // Последний день срока ещё годен.
  expect(await card(id)).toMatchObject({ onHand: 10, available: 10, expired: 0, nearestExpiry: today() });

  const [first] = await lotsOf(id);
  await ctx.db.update(stockLots).set({ expiresOn: inDays(-1) }).where(eq(stockLots.id, first.id));
  expect(await card(id)).toMatchObject({ onHand: 10, available: 6, expired: 4, nearestExpiry: inDays(200) });
  expect((await lotsOf(id)).map((lot: { state: string }) => lot.state)).toEqual(["expired", "fresh"]);
  expect((await call(manager, "GET", "/stock/lots?state=attention")).data.items).toHaveLength(1);

  // Обещано 6 годных: из годной партии взять нельзя, просроченную списать можно.
  await reserve(id, 6);
  const off = (lotId: string, quantity: number) => call(admin, "POST", "/stock/write-offs", { lotId, quantity, reason: "expired" });
  const [, fresh] = await lotsOf(id);
  expect((await off(fresh.id, 1)).status).toBe(409);
  expect((await off(first.id, 1)).status).toBe(201);
  await reserve(id, 0);

  await call(admin, "PATCH", "/settings", { expiryTracking: false });
  expect(await card(id)).toMatchObject({ onHand: 9, available: 9, expired: 0, nearestExpiry: null });
  expect((await lotsOf(id)).every((lot: { expiresOn: null }) => lot.expiresOn === null)).toBe(true);
  expect((await receive([{ productId: id, quantity: 1, unitCost: 1 }])).status).toBe(201);
  await call(admin, "PATCH", "/settings", { expiryTracking: true });
  expect((await card(id)).expired).toBe(3);
});

test("историю склада нельзя изменить, остаток не уходит в минус даже в обход правил", async () => {
  const id = await addProduct("PL-1");
  await receive([item(id, 1)]);
  await expect(ctx.db.delete(stockMovements)).rejects.toThrow();
  await expect(ctx.db.update(stockMovements).set({ onHandDelta: 5 })).rejects.toThrow();
  await expect(ctx.db.update(stockLevels).set({ onHand: -1 })).rejects.toThrow();
  await expect(reserve(id, 2)).rejects.toThrow();
});

test("опустевшую партию можно найти и вернуть в неё ошибочно списанное", async () => {
  const id = await addProduct("PL-1");
  await receive([item(id, 4)]);
  const [lot] = await lotsOf(id);
  await call(admin, "POST", "/stock/write-offs", { lotId: lot.id, quantity: 4, reason: "lost" });
  expect(await lotsOf(id)).toHaveLength(0);
  const { items } = (await call(admin, "GET", `/stock/lots?product=${id}&empty=1`)).data;
  expect(items).toMatchObject([{ id: lot.id, remaining: 0 }]);
  expect((await call(admin, "POST", "/stock/adjustments", { lotId: lot.id, expected: 0, actual: 4, comment: "нашли" })).status).toBe(201);
  expect(await card(id)).toMatchObject({ onHand: 4, available: 4 });
});
