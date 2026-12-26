import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeEach, expect, test } from "vitest";
import { today } from "@/server/dates";
import { api, call } from "./helpers";
import { createInventory, item } from "./inventory-helpers";

const uploads = mkdtempSync(path.join(tmpdir(), "crm-uploads-"));
process.env.UPLOADS_DIR = uploads;
afterAll(() => rmSync(uploads, { recursive: true, force: true }));

let ctx: Awaited<ReturnType<typeof createInventory>>;
let admin: string;
let manager: string;
let courier: string;
beforeEach(async () => {
  ctx = await createInventory();
  ({ admin, manager, courier } = ctx.session);
});

const { addProduct, receive, card, lotsOf } = {
  addProduct: (...args: Parameters<typeof ctx.addProduct>) => ctx.addProduct(...args),
  receive: (...args: Parameters<typeof ctx.receive>) => ctx.receive(...args),
  card: (id: string) => ctx.card(id),
  lotsOf: (id: string) => ctx.lotsOf(id),
};

test("курьер не видит склад, менеджер только читает и не получает закупочные цены", async () => {
  const id = await addProduct("PL-1");
  await receive([item(id, 10)]);
  const [lot] = await lotsOf(id);
  const reads = ["/products", `/products/${id}`, `/products/${id}/movements`, "/stock/lots", "/categories"];
  for (const url of reads) {
    expect((await call(undefined, "GET", url)).status, url).toBe(401);
    expect((await call(courier, "GET", url)).status, url).toBe(403);
    const { status, data } = await call(manager, "GET", url);
    expect(status, url).toBe(200);
    expect(JSON.stringify(data), url).not.toMatch(/cost|100000/i);
  }
  expect((await call(manager, "GET", "/stock/receipts")).status).toBe(403);
  expect((await call(manager, "GET", "/settings")).status).toBe(403);

  for (const session of [manager, courier]) {
    const statuses = [
      await call(session, "POST", "/products", ctx.form("PL-2")),
      await call(session, "PATCH", `/products/${id}`, { salePrice: 1 }),
      await call(session, "POST", "/categories", { nameRu: "Новая", nameUz: "Янги" }),
      await call(session, "PATCH", `/categories/${ctx.categoryId}`, { nameRu: "Новая", nameUz: "Янги" }),
      await call(session, "POST", "/stock/receipts", { receivedOn: today(), items: [item(id, 1)] }),
      await call(session, "POST", "/stock/write-offs", { lotId: lot.id, quantity: 1, reason: "lost" }),
      await call(session, "POST", "/stock/adjustments", { lotId: lot.id, expected: 10, actual: 1, comment: "пересчёт" }),
      await call(session, "PATCH", "/settings", { expiryTracking: false }),
      await call(session, "POST", `/products/${id}/images`, new Uint8Array([1])),
    ].map((response) => response.status);
    expect(statuses).toEqual(Array(9).fill(403));
  }
  expect(await card(id)).toMatchObject({ onHand: 10, averageCost: 100_000, salePrice: 200_000 });
});

test("товар: ошибки по полям, артикул не повторяется, правка одного поля не стирает остальные", async () => {
  const invalid = await call(admin, "POST", "/products", { sku: "крем", nameRu: "", nameUz: "Б", categoryId: "x", salePrice: -1, minStock: 1.5 });
  expect(invalid.status).toBe(400);
  expect(Object.keys(invalid.data.fields).sort()).toEqual(["categoryId", "minStock", "nameRu", "nameUz", "salePrice", "sku", "tracksExpiry"]);

  const id = await addProduct("pl-1", { description: "Описание" });
  expect((await call(admin, "POST", "/products", ctx.form("PL-1"))).data.fields).toHaveProperty("sku");
  expect((await call(admin, "PATCH", `/products/${id}`, { minStock: 7 })).status).toBe(200);
  expect(await card(id)).toMatchObject({ sku: "PL-1", description: "Описание", minStock: 7, salePrice: 200_000, onHand: 0, available: 0 });
  await call(admin, "PATCH", `/products/${id}`, { description: "" });
  expect((await card(id)).description).toBeNull();
});

test("изменение цены попадает в историю и журнал", async () => {
  const id = await addProduct("PL-1");
  await call(admin, "PATCH", `/products/${id}`, { salePrice: 250_000 });
  await call(admin, "PATCH", `/products/${id}`, { salePrice: 250_000 });
  expect((await card(id)).prices.map((row: { oldPrice: number; newPrice: number }) => [row.oldPrice, row.newPrice])).toEqual([[200_000, 250_000], [null, 200_000]]);
  const { items } = await (await api.audit(admin)).json();
  expect(items.filter((row: { action: string }) => row.action === "product_updated")).toMatchObject([{ before: { salePrice: 200_000 }, after: { salePrice: 250_000 } }]);
});

test("список: поиск без учёта регистра, заканчивающиеся товары, архив", async () => {
  const cream = await addProduct("CR-1", { nameRu: "Крем с церамидами 50%", nameUz: "Керамидли крем" });
  const peel = await addProduct("PL-1", { nameRu: "Пилинг", nameUz: "Қизил пилинг", minStock: 10 });
  await receive([item(cream, 6), item(peel, 10)]);
  const find = async (query: string) => (await call(manager, "GET", `/products?${query}`)).data.items.map((row: { sku: string }) => row.sku);

  expect(await find(`q=${encodeURIComponent("КРЕМ")}`)).toEqual(["CR-1"]);
  expect(await find(`q=${encodeURIComponent("қизил")}`)).toEqual(["PL-1"]);
  expect(await find("q=pl-")).toEqual(["PL-1"]);
  expect(await find(`q=${encodeURIComponent("50%")}`)).toEqual(["CR-1"]);
  expect(await find(`q=${encodeURIComponent("_")}`)).toEqual([]);
  expect(await find("state=low")).toEqual(["PL-1"]);
  expect(await find("state=unknown&page=abc&category=x")).toEqual(["CR-1", "PL-1"]);

  expect((await call(admin, "PATCH", `/products/${cream}`, { status: "archived" })).status).toBe(409);
  const [lot] = await lotsOf(cream);
  await call(admin, "POST", "/stock/write-offs", { lotId: lot.id, quantity: 6, reason: "damaged" });
  expect((await call(admin, "PATCH", `/products/${cream}`, { status: "archived" })).status).toBe(200);
  expect(await find("state=archived")).toEqual(["CR-1"]);
  expect(await find("")).toEqual(["PL-1"]);
});

test("фото: тип по содержимому, без данных о съёмке, доступ только офису", async () => {
  const id = await addProduct("PL-1");
  const photo = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "#e39a2d" } })
    .withExif({ IFD0: { Copyright: "secret-place" } })
    .jpeg()
    .toBuffer();
  const add = (file: Uint8Array) => call(admin, "POST", `/products/${id}/images`, file);

  expect((await add(new TextEncoder().encode("<svg onload=alert(1)>"))).status).toBe(400);
  expect((await add(new Uint8Array(10 * 1024 * 1024 + 1))).status).toBe(400);
  const [first, second] = [(await add(photo)).data, (await add(photo)).data];
  expect([first.isMain, second.isMain]).toEqual([true, false]);
  const stored = await sharp(readFileSync(path.join(uploads, `${first.id}.webp`))).metadata();
  expect([stored.format, stored.width, stored.exif]).toEqual(["webp", 1600, undefined]);

  expect((await call(manager, "GET", `/product-images/${first.id}`)).status).toBe(200);
  expect((await call(courier, "GET", `/product-images/${first.id}`)).status).toBe(403);
  expect((await call(undefined, "GET", `/product-images/${first.id}`)).status).toBe(401);
  expect((await call(manager, "DELETE", `/product-images/${first.id}`)).status).toBe(403);
  expect((await call(manager, "PATCH", `/product-images/${second.id}`)).status).toBe(403);

  await call(admin, "PATCH", `/product-images/${second.id}`);
  expect((await card(id)).mainImageId).toBe(second.id);
  await call(admin, "DELETE", `/product-images/${second.id}`);
  expect((await card(id)).images).toEqual([{ id: first.id, isMain: true }]);
  expect(readdirSync(uploads)).toEqual([`${first.id}.webp`]);
});
