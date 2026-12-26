import { eq, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { burnedPart, returnEffect } from "@/server/bonuses/calc";
import { addDays, today } from "@/server/dates";
import { products, stockLots, stockMovements } from "@/server/db/schema";
import { runChecks } from "@/server/notifications/checks";
import { call } from "./helpers";
import { createShop } from "./order-helpers";

async function createReturns(options = {}) {
  const shop = await createShop(options);
  const { admin, manager } = shop.session;
  return {
    ...shop,
    /** Доставленный и полностью оплаченный заказ. */
    async delivered(extra = {}, payment?: number) {
      const id = await shop.confirmed(extra);
      const { remaining } = await shop.order(id);
      if (payment ?? remaining) await shop.must(shop.pay(id, payment ?? remaining));
      await shop.must(shop.act(id, "pack"));
      await shop.must(shop.act(id, "ship"));
      await shop.must(shop.complete(id));
      return id;
    },
    /** `lines` — сколько вернуть по каждой строке заказа, по порядку. */
    async request(orderId: string, lines: number[], extra = {}, session = manager) {
      const { items } = await shop.order(orderId);
      const chosen = lines.map((quantity, index) => ({ orderItemId: items[index].id, quantity })).filter((line) => line.quantity > 0);
      return call(session, "POST", "/returns", { orderId, reason: "not_needed", items: chosen, ...extra });
    },
    approve: (id: string, session = admin) => call(session, "POST", `/returns/${id}/approve`, {}),
    reject: (id: string, session = admin) => call(session, "POST", `/returns/${id}/reject`, { reason: "Срок возврата прошёл" }),
    /** `lines` — пары «годных, повреждённых» по строкам возврата. */
    async finish(id: string, lines: [number, number][], session = admin, key?: string) {
      const { items } = (await call(admin, "GET", `/returns/${id}`)).data;
      return call(session, "POST", `/returns/${id}/complete`, { items: lines.map(([good, damaged], index) => ({ id: items[index].id, good, damaged })) }, key);
    },
    async returned(orderId: string, lines: number[], accepted: [number, number][]) {
      const { id } = await shop.must(this.request(orderId, lines));
      await shop.must(this.approve(id));
      return { id: id as string, ...(await shop.must(this.finish(id, accepted))) };
    },
  };
}

test("контрольный пример из SPEC: возврат 1 × А после заказа с баллами и предоплатой", async () => {
  const shop = await createReturns({ bonuses: 250_000 });
  const id = await shop.confirmed({ items: [{ productId: shop.a, quantity: 3 }, { productId: shop.b, quantity: 1 }], bonusSpent: 200_000, deliveryFee: 30_000, paymentPlan: "cash_on_delivery" });
  expect(await shop.order(id)).toMatchObject({ total: 830_000, remaining: 830_000 });
  expect([await shop.stock(shop.a), await shop.bonus()]).toEqual([[10, 3], 50_000]);
  await shop.must(shop.pay(id, 500_000));
  await shop.must(shop.act(id, "pack"));
  await shop.must(shop.act(id, "ship"));
  expect([await shop.states(shop.a), (await shop.order(id)).remaining]).toEqual([[7, 0, 3, 0], 330_000]);
  await shop.must(shop.complete(id, { received: 330_000 }));
  expect([await shop.states(shop.a), (await shop.order(id)).remaining, await shop.bonus()]).toEqual([[7, 0, 0, 3], 0, 66_000]);

  const { toRefund } = await shop.returned(id, [1], [[1, 0]]);
  expect(toRefund).toBe(160_000);
  expect([await shop.states(shop.a), (await shop.order(id)).remaining, await shop.bonus()]).toEqual([[8, 0, 0, 2], -160_000, 102_800]);
  expect((await shop.order(id)).status).toBe("delivered");

  await shop.must(call(shop.session.admin, "POST", `/orders/${id}/refunds`, { amount: 160_000, method: "cash" }));
  expect([await shop.stock(shop.a), (await shop.order(id)).remaining, await shop.bonus()]).toEqual([[8, 0], 0, 102_800]);
  expect((await shop.order(id)).transactions.find((row: any) => row.type === "charge").chargeDelta).toBe(830_000);
});

test("возврат по частям: доли сходятся до сума, лишние баллы не остаются", async () => {
  const shop = await createReturns({ bonuses: 100_000 });
  // 600 000 − 33 334 баллами не делится на три без остатка.
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 3 }], bonusSpent: 33_334 });
  const { total } = await shop.order(id);
  const refunds = [];
  for (let step = 0; step < 3; step += 1) refunds.push((await shop.returned(id, [1], [[1, 0]])).toRefund);
  expect(refunds[2]).toBe(total);
  expect(refunds[0]).toBeGreaterThan(0);
  const order = await shop.order(id);
  expect(order).toMatchObject({ remaining: -total, canReturn: false });
  expect(order.items[0].returned).toBe(3);
  // Списанные баллы вернулись, начисленные отозваны полностью.
  expect(await shop.bonus()).toBe(100_000);
  expect(await shop.stock(shop.a)).toEqual([10, 0]);
});

test("повреждённый товар: клиенту возвращаем деньги, на складе приход и списание, себестоимость не меняется", async () => {
  const shop = await createReturns();
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 2 }] });
  const { id: returnId } = await shop.returned(id, [2], [[1, 1]]);
  expect(await shop.stock(shop.a)).toEqual([9, 0]);
  const rows = await shop.db.select().from(stockMovements).where(eq(stockMovements.returnId, returnId));
  expect(rows.map(({ type, onHandDelta }) => [type, onHandDelta]).sort()).toEqual([["customer_return", 1], ["customer_return", 1], ["write_off", -1]]);
  expect((await shop.order(id)).remaining).toBe(-400_000);
  // Выручки нет, а испорченная единица осталась расходом.
  expect((await shop.order(id)).profit).toBe(-100_000);
  const [lot] = await shop.db.select().from(stockLots).where(eq(stockLots.productId, shop.a));
  expect(lot?.remaining).toBe(9);
});

test("пригодный товар возвращается по той себестоимости, по которой ушёл", async () => {
  const shop = await createReturns();
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 5 }] });
  await shop.must(shop.receive([{ productId: shop.a, quantity: 5, unitCost: 200_000, expiresOn: "2030-01-01" }]));
  const cost = async () => (await shop.db.select().from(products).where(eq(products.id, shop.a)))[0]!.averageCost;
  expect(await cost()).toBe(150_000);
  await shop.returned(id, [5], [[5, 0]]);
  expect(await cost()).toBe(133_333);
});

test("долг: возврат уменьшает его, а баллы начисляются, когда остатка не стало", async () => {
  const shop = await createReturns({ creditLimit: 1_000_000 });
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 2 }], paymentPlan: "credit" }, 200_000);
  expect([(await shop.order(id)).remaining, await shop.bonus()]).toEqual([200_000, 0]);
  expect(await shop.returned(id, [1], [[1, 0]])).toMatchObject({ toRefund: 0 });
  expect([(await shop.order(id)).remaining, await shop.bonus()]).toEqual([0, 4_000]);
});

test("пример из SPEC: баллы потрачены до возврата, возврат по частям", async () => {
  const shop = await createReturns({ bonuses: 200_000 });
  const c = await shop.addProduct("CC-1", { salePrice: 250_000 });
  await shop.must(shop.receive([{ productId: c, quantity: 20, unitCost: 100_000, expiresOn: "2030-01-01" }]));
  const id = await shop.delivered({ items: [{ productId: c, quantity: 4 }], bonusSpent: 200_000 });
  expect(await shop.bonus()).toBe(16_000);
  await shop.confirmed({ items: [{ productId: c, quantity: 1 }], bonusSpent: 16_000 });
  expect(await shop.bonus()).toBe(0);
  await shop.returned(id, [1], [[1, 0]]);
  expect([await shop.bonus(), (await shop.order(id)).status]).toEqual([46_000, "delivered"]);
  await shop.confirmed({ items: [{ productId: c, quantity: 1 }], bonusSpent: 46_000 });
  await shop.returned(id, [3], [[3, 0]]);
  expect([await shop.bonus(), (await shop.order(id)).status]).toEqual([138_000, "delivered"]);
});

test("начисленные баллы потрачены: полный возврат уводит баланс в минус, деньги возвращаются целиком, минус гасится", async () => {
  const shop = await createReturns();
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 5 }] });
  expect(await shop.bonus()).toBe(20_000);
  await shop.confirmed({ bonusSpent: 20_000 });
  const { id: returnId } = await shop.must(shop.request(id, [5]));
  // Расчёт до приёма совпадает с тем, что запишется.
  const { basis, clientBalance, order } = (await call(shop.session.manager, "GET", `/returns/${returnId}`)).data;
  expect(returnEffect(basis, order.remaining, 1_000_000, 0)).toMatchObject({ toRefund: 1_000_000, debtCut: 0, clawback: 20_000, bonusDelta: -20_000 });
  expect(clientBalance).toBe(0);
  await shop.must(shop.approve(returnId));
  expect((await shop.must(shop.finish(returnId, [[5, 0]]))).toRefund).toBe(1_000_000);
  expect(await shop.bonus()).toBe(-20_000);
  const draft = await call(shop.session.manager, "POST", "/orders", shop.form({ bonusSpent: 1 }));
  expect(draft.data.fields).toHaveProperty("bonusSpent");
  await shop.delivered({ items: [{ productId: shop.b, quantity: 3 }] });
  expect(await shop.bonus()).toBe(4_000);
});

test("сгоревшие баллы при возврате не отзываются, в том числе ещё не записанные", async () => {
  const shop = await createReturns();
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 5 }] });
  // Четверть начисленного клиент успел потратить, остальное сгорело.
  await shop.confirmed({ bonusSpent: 5_000 });
  await shop.db.execute(sql`alter table bonus_transactions disable trigger bonus_transactions_append_only`);
  await shop.db.execute(sql`update bonus_transactions set created_at = created_at - interval '13 months'`);
  await shop.db.execute(sql`alter table bonus_transactions enable trigger bonus_transactions_append_only`);
  expect(await shop.bonus()).toBe(0);
  await shop.returned(id, [5], [[5, 0]]);
  expect(await shop.bonus()).toBe(-5_000);
});

test("какая часть начисления сгорела", () => {
  const rows = [
    { id: 1, type: "manual", delta: 100 },
    { id: 2, type: "accrual", delta: 50 },
    { id: 3, type: "spend", delta: -80 },
    { id: 4, type: "expire", delta: -40 },
    { id: 5, type: "accrual", delta: 30 },
  ];
  // Потрачены 80 старых, сгорели ещё 20 старых и 20 из второго поступления.
  expect([1, 2, 5].map((id) => burnedPart(rows, id))).toEqual([20, 20, 0]);
});

test("заявка не меняет склад и деньги, вторая открытая заявка и лишнее количество невозможны", async () => {
  const shop = await createReturns();
  const { a } = shop;
  const draft = await shop.create();
  expect((await shop.request(draft, [1])).data.code).toBe("order_status");
  const id = await shop.delivered({ items: [{ productId: a, quantity: 2 }] });
  expect(await shop.request(id, [3])).toMatchObject({ status: 409, data: { fields: { "items.0.quantity": expect.stringContaining("2") } } });
  expect((await shop.request(id, [1], { reason: "other" })).status).toBe(400);
  const before = await shop.stock(a);
  const { id: returnId } = await shop.must(shop.request(id, [2]));
  expect([await shop.stock(a), (await shop.order(id)).remaining]).toEqual([before, 0]);
  expect((await shop.request(id, [1])).data.code).toBe("return_exists");

  expect((await shop.finish(returnId, [[1, 0]])).data.code).toBe("return_status");
  await shop.must(shop.approve(returnId));
  expect((await shop.finish(returnId, [[2, 1]])).status).toBe(409);
  expect((await shop.finish(returnId, [[0, 0]])).data.code).toBe("return_empty");
  expect(await shop.stock(a)).toEqual(before);

  // Привезли меньше, чем обещали: остальное можно вернуть потом новой заявкой.
  await shop.must(shop.finish(returnId, [[1, 0]]));
  expect((await shop.request(id, [2])).status).toBe(409);
  expect((await shop.request(id, [1])).status).toBe(201);
});

test("повтор запроса о приёме не принимает товар второй раз", async () => {
  const shop = await createReturns();
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 2 }] });
  const { id: returnId } = await shop.must(shop.request(id, [1]));
  await shop.must(shop.approve(returnId));
  const first = await shop.must(shop.finish(returnId, [[1, 0]], shop.session.admin, "same-key"));
  expect(await shop.must(shop.finish(returnId, [[1, 0]], shop.session.admin, "same-key"))).toEqual(first);
  expect(await shop.stock(shop.a)).toEqual([9, 0]);
});

test("права: решение принимает администратор, чужие возвраты не видны, курьеру раздел закрыт", async () => {
  const shop = await createReturns();
  const { admin, manager, courier } = shop.session;
  const own = await shop.delivered();
  const { id } = await shop.must(shop.request(own, [1]));
  expect((await shop.approve(id, manager)).status).toBe(403);
  expect((await shop.reject(id, manager)).status).toBe(403);
  expect((await shop.finish(id, [[1, 0]], manager)).status).toBe(403);
  expect((await call(courier, "GET", "/returns")).status).toBe(403);
  expect((await call(courier, "GET", `/returns/${id}`)).status).toBe(403);

  const foreignClient = await shop.addClient({ ownerId: shop.admin.id });
  const foreign = await shop.must(call(admin, "POST", "/orders", shop.form({ clientId: foreignClient })));
  for (const action of ["confirm", "pack"]) await shop.must(shop.act(foreign.id, action, {}, admin));
  await shop.must(call(admin, "POST", `/orders/${foreign.id}/payments`, { amount: 200_000, method: "cash" }));
  await shop.must(shop.act(foreign.id, "ship", {}, admin));
  await shop.must(shop.complete(foreign.id));
  const items = (await shop.order(foreign.id)).items;
  const body = { orderId: foreign.id, reason: "damaged", items: [{ orderItemId: items[0].id, quantity: 1 }] };
  expect((await call(manager, "POST", "/returns", body)).status).toBe(404);
  const hidden = await shop.must(call(admin, "POST", "/returns", body));
  expect((await call(manager, "GET", `/returns/${hidden.id}`)).status).toBe(404);
  expect((await call(manager, "GET", "/returns?state=all")).data.items.map((row: any) => row.id)).toEqual([id]);
  expect((await call(admin, "GET", "/returns?state=all")).data.total).toBe(2);
});

test("отклонённая заявка ничего не меняет и не мешает новой", async () => {
  const shop = await createReturns();
  const id = await shop.delivered();
  const { id: returnId } = await shop.must(shop.request(id, [1]));
  await shop.must(shop.reject(returnId));
  expect((await call(shop.session.manager, "GET", `/returns/${returnId}`)).data).toMatchObject({ status: "rejected", rejectReason: "Срок возврата прошёл" });
  expect((await shop.approve(returnId)).data.code).toBe("return_status");
  expect((await shop.request(id, [1])).status).toBe(201);
});

test("после возврата сверка склада расхождений не находит", async () => {
  const shop = await createReturns();
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 3 }, { productId: shop.b, quantity: 1 }] });
  await shop.returned(id, [2, 1], [[1, 1], [0, 1]]);
  await runChecks(shop.db);
  const { items } = (await call(shop.session.admin, "GET", "/notifications")).data;
  expect(items.filter((row: any) => row.type === "stock_mismatch")).toEqual([]);
});

test("годный товар возвращается в партию с ближайшим сроком, а не в самую свежую", async () => {
  const shop = await createReturns({ stockA: 4 });
  await shop.must(shop.receive([{ productId: shop.a, quantity: 10, unitCost: 100_000, expiresOn: addDays(today(), 300) }]));
  const id = await shop.delivered({ items: [{ productId: shop.a, quantity: 5 }] });
  await shop.returned(id, [3], [[2, 1]]);
  const lots = await shop.lotsOf(shop.a);
  expect(lots.map((lot: any) => [lot.expiresOn, lot.remaining])).toEqual([[addDays(today(), 100), 2], [addDays(today(), 300), 9]]);
});
