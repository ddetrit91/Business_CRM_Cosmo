import { expect, it } from "vitest";
import { call } from "./helpers";
import { createShop } from "./order-helpers";

it("общий поиск находит заказы, клиентов и товары, а чужое не показывает", async () => {
  const { session, addClient, create, admin, order } = await createShop();
  const foreign = await addClient({ ownerId: admin.id, fullName: "Чужая Клиентка" });
  const { number } = await order(await create({ clientId: foreign }, session.admin));
  const find = async (who: string, q: string) => (await call(who, "GET", `/search?q=${encodeURIComponent(q)}`)).data;

  expect(await find(session.admin, "Чужая")).toMatchObject({ orders: [{ number }], clients: [{ fullName: "Чужая Клиентка" }], products: [] });
  expect(await find(session.manager, "Чужая")).toEqual({ orders: [], clients: [], products: [] });
  expect((await find(session.manager, number)).orders).toEqual([]);
  expect((await find(session.manager, "AA-1")).products).toMatchObject([{ sku: "AA-1" }]);
  expect(JSON.stringify(await find(session.manager, "Тест"))).not.toMatch(/\+998|purchasePrice|averageCost/);
  expect((await find(session.admin, number)).clients).toEqual([]);
  expect((await find(session.manager, "00 000")).clients).not.toEqual([]);
  expect((await find(session.admin, "Ч")).clients).toEqual([]);
  expect((await call(session.courier, "GET", "/search?q=AA-1")).status).toBe(403);
});
