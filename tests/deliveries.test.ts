import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, expect, test } from "vitest";
import { addDays, today } from "@/server/dates";
import { clientAddresses, deliveries, employees, stockLots } from "@/server/db/schema";
import { api, call, signIn } from "./helpers";
import { createShop } from "./order-helpers";

let uploads = "";
beforeAll(async () => {
  uploads = await mkdtemp(path.join(tmpdir(), "crm-photos-"));
  process.env.UPLOADS_DIR = uploads;
});
afterAll(async () => {
  delete process.env.UPLOADS_DIR;
  await rm(uploads, { recursive: true, force: true });
});

const photo = async (background = "#884466") =>
  new Uint8Array(await sharp({ create: { width: 40, height: 30, channels: 3, background } }).jpeg().toBuffer());

async function createDelivery() {
  const shop = await createShop();
  const { admin, manager, courier } = shop.session;
  const plan = { courierId: shop.courier.id, plannedOn: today(), plannedFrom: "10:00", plannedTo: "12:00", note: "Позвонить за час" };
  return {
    ...shop,
    plan,
    assign: (orderId: string, extra = {}, session = manager) => call(session, "POST", "/deliveries", { orderId, ...plan, ...extra }),
    async shipped(extra = {}) {
      const orderId = await shop.packed(extra);
      await shop.must(shop.act(orderId, "ship"));
      return { orderId, id: (await shop.order(orderId)).deliveries[0].id as string };
    },
    fail: (id: string, body: object = { reason: "no_answer" }, session = courier, key?: string) => call(session, "POST", `/deliveries/${id}/fail`, body, key),
    takeBack: (id: string, session = manager, key?: string, body: object = { next: "retry" }) => call(session, "POST", `/deliveries/${id}/accept-return`, body, key),
    complete: (id: string, body = {}, session = courier, key?: string) => call(session, "POST", `/deliveries/${id}/complete`, { recipientType: "client", ...body }, key),
    mine: async (session = courier) => (await call(session, "GET", "/deliveries")).data,
    async secondCourier() {
      const [person] = await shop.db
        .insert(employees)
        .values({ fullName: "Второй Курьер", position: "Курьер", login: "courier2", role: "employee", jobType: "courier", mustChangePassword: false, passwordHash: shop.courier.passwordHash })
        .returning();
      return { id: person!.id, session: await signIn("courier2") };
    },
    admin: shop.admin,
    adminSession: admin,
  };
}

test("назначение на день: курьер видит доставку до передачи товара, склад не меняется", async () => {
  const shop = await createDelivery();
  const orderId = await shop.confirmed({ paymentPlan: "cash_on_delivery", items: [{ productId: shop.a, quantity: 2 }] });
  const { id } = await shop.must(shop.assign(orderId));
  expect(await shop.stock(shop.a)).toEqual([10, 2]);
  expect((await shop.assign(orderId)).data.code).toBe("delivery_exists");

  const { open } = await shop.mine();
  expect(open).toMatchObject([{ id, status: "assigned", plannedOn: today(), plannedFrom: "10:00", note: "Позвонить за час", toCollect: 400_000 }]);

  // Передача использует назначенную доставку, а не создаёт вторую.
  await shop.must(shop.act(orderId, "pack"));
  await shop.must(shop.act(orderId, "ship"));
  const order = await shop.order(orderId);
  expect(order.deliveries).toHaveLength(1);
  expect(order.deliveries[0]).toMatchObject({ id, status: "in_transit", attempt: 1 });
  expect(await shop.stock(shop.a)).toEqual([8, 0]);
});

test("назначение проверяет день, время, курьера и статус заказа", async () => {
  const shop = await createDelivery();
  const draft = await shop.create();
  expect((await shop.assign(draft)).status).toBe(409);
  const orderId = await shop.confirmed();
  expect((await shop.assign(orderId, { plannedOn: addDays(today(), -1) })).data.fields).toHaveProperty("plannedOn");
  expect((await shop.assign(orderId, { plannedTo: "09:00" })).data.fields).toHaveProperty("plannedTo");
  expect((await shop.assign(orderId, { plannedFrom: "25:00" })).data.fields).toHaveProperty("plannedFrom");
  expect((await shop.assign(orderId, { courierId: shop.manager.id })).data.fields).toHaveProperty("courierId");
  expect((await shop.assign(orderId, {}, shop.session.courier)).status).toBe(403);
});

test("назначение можно изменить и отменить только до передачи", async () => {
  const shop = await createDelivery();
  const orderId = await shop.packed({ paymentPlan: "cash_on_delivery" });
  const { id } = await shop.must(shop.assign(orderId));
  const other = await shop.secondCourier();
  await shop.must(call(shop.session.manager, "PATCH", `/deliveries/${id}`, { ...shop.plan, courierId: other.id, plannedOn: addDays(today(), 1) }));
  expect((await shop.mine()).open).toEqual([]);
  expect((await shop.mine(other.session)).open).toHaveLength(1);

  expect((await call(shop.session.manager, "DELETE", `/deliveries/${id}`)).status).toBe(204);
  expect((await shop.mine(other.session)).open).toEqual([]);
  expect((await call(other.session, "GET", `/deliveries/${id}`)).status).toBe(404);

  await shop.must(shop.assign(orderId));
  await shop.must(shop.act(orderId, "ship"));
  const { deliveries: attempts } = await shop.order(orderId);
  expect(attempts[0].attempt).toBe(2);
  expect((await call(shop.session.manager, "DELETE", `/deliveries/${attempts[0].id}`)).data.code).toBe("delivery_status");
});

test("отмена заказа закрывает назначенную доставку", async () => {
  const shop = await createDelivery();
  const orderId = await shop.confirmed();
  await shop.must(shop.assign(orderId));
  await shop.must(shop.act(orderId, "cancel", { reason: "Клиент передумал" }));
  expect((await shop.order(orderId)).deliveries[0].status).toBe("cancelled");
  expect((await shop.mine()).open).toEqual([]);
});

test("неудача, возврат на склад и вторая доставка: товар продан ровно один раз", async () => {
  const shop = await createDelivery();
  const { orderId, id } = await shop.shipped({ paymentPlan: "cash_on_delivery", items: [{ productId: shop.a, quantity: 3 }] });
  const [lotBefore] = await shop.lotsOf(shop.a);
  expect(await shop.states(shop.a)).toEqual([7, 0, 3, 0]);

  expect((await shop.takeBack(id)).data.code).toBe("delivery_status");
  expect((await shop.fail(id, { reason: "other" })).data.fields).toHaveProperty("comment");
  await shop.must(shop.fail(id));
  expect((await shop.order(orderId)).status).toBe("shipping");
  // Пока товар у курьера, он в пути.
  expect(await shop.states(shop.a)).toEqual([7, 0, 3, 0]);
  expect((await shop.complete(id, { received: 600_000 })).data.code).toBe("delivery_status");

  const first = await shop.must(shop.takeBack(id, shop.session.manager, "back"));
  expect(await shop.must(shop.takeBack(id, shop.session.manager, "back"))).toEqual(first);
  expect(await shop.states(shop.a)).toEqual([10, 3, 0, 0]);
  const [lotAfter] = await shop.lotsOf(shop.a);
  expect([lotAfter.id, lotAfter.remaining]).toEqual([lotBefore.id, lotBefore.remaining + 3]);
  const waiting = await shop.order(orderId);
  expect(waiting.status).toBe("packing");
  expect(waiting.deliveries[0]).toMatchObject({ status: "returned", failReason: "no_answer" });
  expect(waiting).not.toHaveProperty("profit");

  await shop.must(shop.act(orderId, "ship"));
  const [second] = (await shop.order(orderId)).deliveries;
  expect(second.attempt).toBe(2);
  await shop.must(shop.complete(second.id, { received: 600_000 }));
  expect(await shop.states(shop.a)).toEqual([7, 0, 0, 3]);
  const done = (await call(shop.adminSession, "GET", `/orders/${orderId}`)).data;
  expect(done).toMatchObject({ status: "delivered", remaining: 0, cost: 300_000 });
  const { items } = (await call(shop.adminSession, "GET", `/products/${shop.a}/movements`)).data;
  const total = (type: string) => items.filter((row: any) => row.type === type).reduce((sum: number, row: any) => sum + row.onHandDelta, 0);
  expect([total("shipment"), total("delivery_return")]).toEqual([-6, 3]);
  // Возврат в доступный остаток и новый резерв — две отдельные записи.
  expect(items.map((row: any) => [row.type, row.onHandDelta, row.reservedDelta, row.inTransitDelta])).toEqual([
    ["sale", 0, 0, -3],
    ["shipment", -3, -3, 3],
    ["reserve", 0, 3, 0],
    ["delivery_return", 3, 0, -3],
    ["shipment", -3, -3, 3],
    ["reserve", 0, 3, 0],
    ["receipt", 10, 0, 0],
  ]);
});

test("товар принят, заказ отменён: товар доступен другим, начисление снято, деньги и баллы возвращаются", async () => {
  const shop = await createDelivery();
  await shop.must(call(shop.adminSession, "POST", `/clients/${shop.clientId}/bonuses/adjust`, { delta: 50_000, comment: "Начальные баллы" }));
  const orderId = await shop.packed({ items: [{ productId: shop.a, quantity: 10 }], bonusSpent: 50_000 });
  await shop.must(shop.pay(orderId, 1_950_000));
  await shop.must(shop.act(orderId, "ship"));
  const { id } = (await shop.order(orderId)).deliveries[0];
  await shop.must(shop.fail(id, { reason: "refused" }));
  expect((await shop.takeBack(id, undefined, undefined, { next: "cancel" })).data.fields).toHaveProperty("reason");
  expect((await shop.takeBack(id, undefined, undefined, {})).status).toBe(400);
  expect(await shop.states(shop.a)).toEqual([0, 0, 10, 0]);

  const body = { next: "cancel", reason: "Клиент отказался" };
  const done = await shop.must(shop.takeBack(id, undefined, "cancel", body));
  expect(done.toRefund).toBe(1_950_000);
  expect(await shop.must(shop.takeBack(id, undefined, "cancel", body))).toEqual(done);
  expect(await shop.states(shop.a)).toEqual([10, 0, 0, 0]);
  expect(await shop.bonus()).toBe(50_000);
  const order = await shop.order(orderId);
  expect(order).toMatchObject({ status: "cancelled", cancelReason: "Клиент отказался", charged: 0, remaining: -1_950_000 });
  expect(order.deliveries[0].status).toBe("returned");
  // Весь товар сразу можно обещать другому заказу.
  await shop.confirmed({ clientId: await shop.addClient(), items: [{ productId: shop.a, quantity: 10 }] });
  expect(await shop.states(shop.a)).toEqual([10, 10, 0, 0]);
});

test("товар в пути не продать второй раз, а сам товар нельзя убрать в архив", async () => {
  const shop = await createDelivery();
  const { id } = await shop.shipped({ paymentPlan: "cash_on_delivery", items: [{ productId: shop.a, quantity: 10 }] });
  const other = await shop.create({ clientId: await shop.addClient() });
  expect((await shop.act(other, "confirm")).data.code).toBe("not_enough_stock");
  const archive = () => call(shop.adminSession, "PATCH", `/products/${shop.a}`, { status: "archived" });
  expect((await archive()).data.code).toBe("product_has_stock");
  await shop.must(shop.complete(id, { received: 2_000_000 }));
  expect(await shop.states(shop.a)).toEqual([0, 0, 0, 10]);
  await shop.must(archive());
});

test("неудача после двух попыток возвращает только то, что было у курьера", async () => {
  const shop = await createDelivery();
  const { orderId, id } = await shop.shipped({ paymentPlan: "cash_on_delivery", items: [{ productId: shop.a, quantity: 4 }] });
  await shop.must(shop.fail(id));
  await shop.must(shop.takeBack(id));
  await shop.must(shop.act(orderId, "ship"));
  const second = (await shop.order(orderId)).deliveries[0].id;
  await shop.must(shop.fail(second, { reason: "refused" }));
  await shop.must(shop.takeBack(second));
  expect(await shop.stock(shop.a)).toEqual([10, 4]);
  await shop.must(shop.act(orderId, "cancel", { reason: "Клиент отказался" }));
  expect(await shop.stock(shop.a)).toEqual([10, 0]);
});

test("возвращённый просроченный товар не уходит во вторую доставку", async () => {
  const shop = await createDelivery();
  const { orderId, id } = await shop.shipped({ paymentPlan: "cash_on_delivery", items: [{ productId: shop.a, quantity: 10 }] });
  await shop.db.update(stockLots).set({ expiresOn: addDays(today(), -1) }).where(eq(stockLots.productId, shop.a));
  await shop.must(shop.fail(id));
  await shop.must(shop.takeBack(id));
  expect((await shop.act(orderId, "ship")).data.code).toBe("not_enough_stock");
  expect((await shop.order(orderId)).status).toBe("packing");
});

test("себестоимость после возврата товара остаётся точной", async () => {
  const shop = await createDelivery();
  const { id } = await shop.shipped({ paymentPlan: "cash_on_delivery", items: [{ productId: shop.a, quantity: 10 }] });
  await shop.must(shop.receive([{ productId: shop.a, quantity: 10, unitCost: 200_000, expiresOn: addDays(today(), 50) }]));
  await shop.must(shop.fail(id));
  await shop.must(shop.takeBack(id));
  expect((await shop.card(shop.a)).averageCost).toBe(150_000);
});

test("другому человеку заказ передают только с фото, чужие фото закрыты", async () => {
  const shop = await createDelivery();
  const { orderId, id } = await shop.shipped({ paymentPlan: "cash_on_delivery" });
  const body = { recipientType: "other", recipientName: "Администратор салона", received: 200_000 };
  expect((await shop.complete(id, body)).data.fields).toHaveProperty("photo");
  expect((await call(shop.session.courier, "POST", `/deliveries/${id}/photos`, new Uint8Array([1, 2, 3]))).status).toBe(400);
  expect((await call(shop.session.manager, "POST", `/deliveries/${id}/photos`, await photo())).status).toBe(403);

  const file = await photo();
  const saved = await shop.must(call(shop.session.courier, "POST", `/deliveries/${id}/photos`, file, "photo-1"));
  // Повтор после обрыва связи не добавляет второе фото.
  expect(await shop.must(call(shop.session.courier, "POST", `/deliveries/${id}/photos`, file, "photo-1"))).toEqual(saved);
  await shop.must(shop.complete(id, body));
  const [delivery] = (await shop.order(orderId)).deliveries;
  expect(delivery).toMatchObject({ photos: [saved.id], recipientName: "Администратор салона" });

  const other = await shop.secondCourier();
  const see = async (session?: string) => (await call(session, "GET", `/delivery-photos/${saved.id}`)).status;
  expect(await Promise.all([see(shop.session.manager), see(shop.session.courier), see(other.session), see()])).toEqual([200, 200, 404, 401]);
});

test("курьер не видит цен, долгов и чужих доставок", async () => {
  const shop = await createDelivery();
  const { orderId, id } = await shop.shipped({ paymentPlan: "cash_on_delivery", comment: "Внутренняя заметка о скидке" });
  const other = await shop.secondCourier();
  for (const [method, url, body] of [
    ["GET", `/deliveries/${id}`],
    ["POST", `/deliveries/${id}/complete`, { recipientType: "client", received: 200_000 }],
    ["POST", `/deliveries/${id}/fail`, { reason: "refused" }],
  ] as const) {
    expect((await call(other.session, method, url, body)).status, url).toBe(404);
  }
  expect((await call(shop.session.courier, "GET", `/orders/${orderId}`)).status).toBe(403);
  expect((await shop.takeBack(id, shop.session.courier)).status).toBe(403);
  expect((await shop.fail(id, undefined, shop.session.manager)).status).toBe(403);

  const card = (await call(shop.session.courier, "GET", `/deliveries/${id}`)).data;
  expect(card).toMatchObject({ clientName: "Тест Клиент", toCollect: 200_000, items: [{ quantity: 1 }] });
  const text = JSON.stringify(card);
  for (const secret of ["unitPrice", "creditLimit", "bonus", "unitCost", "Внутренняя заметка", "ownerId"]) expect(text).not.toContain(secret);

  // Начисленные баллы и лимит клиента не приходят и в ответах на действия.
  const short = await shop.complete(id, { received: 1 });
  expect(short.status).toBe(409);
  expect(JSON.stringify(short.data)).not.toMatch(/лимит/i);
  expect(await shop.must(shop.complete(id, { received: 200_000 }))).toEqual({ id });
});

test("через неделю после завершения контакты клиента скрываются", async () => {
  const shop = await createDelivery();
  const { id } = await shop.shipped({ paymentPlan: "cash_on_delivery" });
  await shop.must(shop.complete(id, { received: 200_000 }));
  expect((await shop.mine()).finished[0].phone).toMatch(/^\+998/);
  await shop.db.update(deliveries).set({ finishedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(deliveries.id, id));
  const { finished } = await shop.mine();
  expect(finished).toMatchObject([{ id, clientName: null, phone: null, address: null, point: null }]);
  expect((await call(shop.session.courier, "GET", `/deliveries/${id}`)).data).toMatchObject({ phone: null, address: null });
});

test("менеджер видит доставки только своих заказов", async () => {
  const shop = await createDelivery();
  const foreign = await shop.must(call(shop.adminSession, "POST", "/clients", { fullName: "Чужой Клиент", phone: "+998000009999", ownerId: shop.admin.id }));
  const { id: orderId } = await shop.must(call(shop.adminSession, "POST", "/orders", shop.form({ clientId: foreign.id })));
  await shop.must(shop.act(orderId, "confirm", {}, shop.adminSession));
  const day = async (session: string) => (await call(session, "GET", `/deliveries?day=${today()}`)).data;
  expect((await day(shop.adminSession)).waiting).toHaveLength(1);
  expect((await day(shop.session.manager)).waiting).toHaveLength(0);
  expect((await shop.assign(orderId)).status).toBe(404);
  const { id } = await shop.must(shop.assign(orderId, {}, shop.adminSession));
  expect((await day(shop.adminSession)).items).toHaveLength(1);
  expect((await day(shop.session.manager)).items).toHaveLength(0);
  expect((await call(shop.session.manager, "DELETE", `/deliveries/${id}`)).status).toBe(404);
});

test("точка на карте идёт из адреса клиента в заказ и к курьеру, а после отправки не меняется", async () => {
  const shop = await createDelivery();
  const point = { latitude: 41.31, longitude: 69.28 };
  const address = { label: "Салон", address: "Ташкент, улица Примерная, 5", landmark: null, point, isMain: true };
  await shop.must(call(shop.session.manager, "PATCH", `/clients/${shop.clientId}`, { addresses: [address] }));
  expect((await call(shop.session.manager, "GET", `/clients/${shop.clientId}`)).data.addresses[0].point).toEqual(point);
  expect((await call(shop.session.manager, "PATCH", `/clients/${shop.clientId}`, { addresses: [{ ...address, point: { latitude: 141, longitude: 1 } }] })).status).toBe(400);

  const { id } = await shop.shipped({ paymentPlan: "cash_on_delivery", point });
  await shop.db.update(clientAddresses).set({ latitude: 1, longitude: 1 });
  expect((await call(shop.session.courier, "GET", `/deliveries/${id}`)).data.point).toEqual(point);
});

test("блокировка курьера: назначенные доставки передаются, начатые остаются", async () => {
  const shop = await createDelivery();
  const other = await shop.secondCourier();
  const started = await shop.shipped({ paymentPlan: "cash_on_delivery" });
  const orderId = await shop.confirmed();
  await shop.must(shop.assign(orderId));
  const change = async (body: object) => {
    const response = await api.update(shop.courier.id, body, shop.adminSession);
    return { status: response.status, data: (await response.json()) as any };
  };
  expect((await change({ status: "blocked" })).data.fields).toHaveProperty("transferDeliveriesTo");
  expect((await change({ access: "manager", transferDeliveriesTo: other.id })).data.fields).toHaveProperty("access");
  expect((await change({ status: "blocked", transferDeliveriesTo: other.id })).status).toBe(200);
  expect((await shop.mine(other.session)).open).toHaveLength(1);
  // Товар остался у прежнего курьера, доставку за него завершает администратор.
  expect((await shop.order(started.orderId)).deliveries[0].courierName).toBe("Тест Курьер");
  await shop.must(shop.complete(started.id, { received: 200_000 }, shop.adminSession));
});
