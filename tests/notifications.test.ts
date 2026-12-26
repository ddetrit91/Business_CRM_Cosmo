import { eq, sql } from "drizzle-orm";
import { expect, test } from "vitest";
import { addDays, today } from "@/server/dates";
import { clients, financeTransactions, jobRuns, notifications, orders, stockLots } from "@/server/db/schema";
import { runChecks } from "@/server/notifications/checks";
import { call } from "./helpers";
import { createShop } from "./order-helpers";

async function createNotices(options = {}) {
  const shop = await createShop({ stockA: 20, stockB: 20, ...options });
  const inbox = async (session: string, state = "unread") => (await call(session, "GET", `/notifications?state=${state}`)).data.items as { id: number; type: string; href: string; params: any }[];
  return { ...shop, inbox, types: async (session: string, state?: string) => (await inbox(session, state)).map((row) => row.type) };
}

test("заказ и доставка: каждый узнаёт о своём, автор действия уведомления не получает", async () => {
  const shop = await createNotices();
  const { admin, manager, courier } = shop.session;
  const id = await shop.packed({ paymentPlan: "cash_on_delivery" });
  expect(await shop.types(admin)).toEqual(["order_confirmed"]);
  expect(await shop.types(manager)).toEqual([]);

  const { id: deliveryId } = await shop.must(call(manager, "POST", "/deliveries", { orderId: id, courierId: shop.courier.id, plannedOn: today() }));
  const [assigned] = await shop.inbox(courier);
  expect(assigned).toMatchObject({ type: "delivery_assigned", href: `/courier/${deliveryId}` });
  await shop.must(call(manager, "PATCH", `/deliveries/${deliveryId}`, { courierId: shop.courier.id, plannedOn: addDays(today(), 1) }));
  expect(await shop.types(courier)).toEqual(["delivery_changed", "delivery_assigned"]);

  await shop.must(shop.act(id, "ship"));
  await shop.must(call(courier, "POST", `/deliveries/${deliveryId}/fail`, { reason: "no_answer" }));
  expect(await shop.types(manager)).toEqual(["delivery_failed"]);
  expect(await shop.types(admin)).toEqual(["delivery_failed", "order_confirmed"]);
  // Товар приняли: дело закрыто для всех.
  await shop.must(call(manager, "POST", `/deliveries/${deliveryId}/accept-return`, { next: "retry" }));
  expect(await shop.types(manager)).toEqual([]);
  expect(await shop.types(admin)).toEqual(["order_confirmed"]);
});

test("отмена заказа: курьеру не ехать, администратору вернуть деньги, после возврата сообщение закрыто", async () => {
  const shop = await createNotices();
  const { admin, manager, courier } = shop.session;
  const id = await shop.confirmed();
  await shop.must(shop.pay(id, 200_000));
  await shop.must(call(manager, "POST", "/deliveries", { orderId: id, courierId: shop.courier.id, plannedOn: today() }));
  await shop.must(shop.act(id, "cancel", { reason: "Клиент передумал" }));
  expect((await shop.types(courier))[0]).toBe("delivery_unassigned");
  expect((await shop.inbox(admin))[0]).toMatchObject({ type: "refund_due", params: { amount: 200_000 } });
  await shop.must(call(admin, "POST", `/orders/${id}/refunds`, { amount: 200_000, method: "cash" }));
  expect(await shop.types(admin)).not.toContain("refund_due");
  expect(await shop.types(manager)).toEqual(["money_refunded"]);
});

test("возврат: заявка приходит администратору, решения — ответственному", async () => {
  const shop = await createNotices();
  const { admin, manager } = shop.session;
  const orderId = await shop.packed({ paymentPlan: "cash_on_delivery" });
  await shop.must(shop.act(orderId, "ship"));
  await shop.must(shop.complete(orderId, { received: 200_000 }));
  const { items } = await shop.order(orderId);
  const { id } = await shop.must(call(manager, "POST", "/returns", { orderId, reason: "damaged", items: [{ orderItemId: items[0].id, quantity: 1 }] }));
  expect((await shop.inbox(admin))[0]).toMatchObject({ type: "return_requested", href: `/returns/${id}` });
  await shop.must(call(admin, "POST", `/returns/${id}/approve`, {}));
  expect(await shop.types(admin)).not.toContain("return_requested");
  const card = (await call(admin, "GET", `/returns/${id}`)).data;
  await shop.must(call(admin, "POST", `/returns/${id}/complete`, { items: [{ id: card.items[0].id, good: 1, damaged: 0 }] }));
  expect(await shop.types(manager)).toEqual(["return_completed", "return_approved", "order_delivered"]);
});

test("остаток: сообщение приходит один раз, закрывается после поступления и приходит снова", async () => {
  const shop = await createNotices({ stockA: 7 });
  const { admin } = shop.session;
  const stock = async () => (await shop.inbox(admin)).filter((row) => row.type.startsWith("stock_"));
  expect(await stock()).toEqual([]);
  // Минимум 5: резерв двух штук оставляет ровно 5.
  await shop.confirmed({ items: [{ productId: shop.a, quantity: 2 }] });
  expect(await stock()).toMatchObject([{ type: "stock_low", params: { quantity: 5 }, href: `/inventory/${shop.a}` }]);
  const second = await shop.confirmed({ items: [{ productId: shop.a, quantity: 1 }] });
  expect(await stock()).toHaveLength(1);
  await shop.confirmed({ items: [{ productId: shop.a, quantity: 4 }] });
  expect((await stock()).map((row) => row.type)).toEqual(["stock_out"]);
  await shop.must(shop.act(second, "cancel", { reason: "Клиент передумал" }));
  // Стало чуть больше нуля: «закончился» уже неправда.
  expect((await stock()).map((row) => row.type)).toEqual(["stock_low"]);
  await shop.must(shop.receive([{ productId: shop.a, quantity: 50, unitCost: 100_000, expiresOn: addDays(today(), 200) }]));
  expect(await stock()).toEqual([]);
});

test("отказ в подтверждении не оставляет уведомлений", async () => {
  const shop = await createNotices({ stockA: 2 });
  const before = await shop.db.select().from(notifications);
  const id = await shop.create({ items: [{ productId: shop.b, quantity: 1 }, { productId: shop.a, quantity: 3 }] });
  expect((await shop.act(id, "confirm")).status).toBe(409);
  expect(await shop.db.select().from(notifications)).toHaveLength(before.length);
});

test("проверки по времени: сроки, нехватка, просрочка, контакты, наличные. Второй запуск повторов не создаёт", async () => {
  const shop = await createNotices({ creditLimit: 1_000_000 });
  const { admin, manager } = shop.session;
  const debt = await shop.packed({ paymentPlan: "credit" });
  await shop.must(shop.act(debt, "ship"));
  await shop.must(shop.complete(debt));
  const cash = await shop.packed({ paymentPlan: "cash_on_delivery" });
  await shop.must(shop.act(cash, "ship"));
  const { deliveries } = await shop.order(cash);
  await shop.must(call(shop.session.courier, "POST", `/deliveries/${deliveries[0].id}/complete`, { recipientType: "client", received: 200_000 }));
  await shop.confirmed({ items: [{ productId: shop.b, quantity: 2 }] });

  const old = new Date(Date.now() - 20 * 86_400_000);
  await shop.db.update(orders).set({ deliveredAt: old }).where(eq(orders.id, debt));
  await shop.db.update(clients).set({ nextContactOn: today() }).where(eq(clients.id, shop.clientId));
  await shop.db.update(stockLots).set({ expiresOn: addDays(today(), 5) }).where(eq(stockLots.productId, shop.a));
  await shop.db.update(stockLots).set({ expiresOn: addDays(today(), -1) }).where(eq(stockLots.productId, shop.b));
  await runChecks(shop.db);
  const found = await shop.types(admin);
  expect(found).toEqual(expect.arrayContaining(["debt_overdue", "lot_expiring", "lot_expired", "order_shortage", "stock_out"]));
  // Наличные курьер взял только что.
  expect(found).not.toContain("cash_held");
  expect(await shop.types(manager)).toEqual(expect.arrayContaining(["debt_overdue", "order_shortage", "contact_due"]));
  expect(await shop.types(manager)).not.toContain("lot_expired");

  const count = (await shop.db.select().from(notifications)).length;
  await runChecks(shop.db);
  expect((await shop.db.select().from(notifications)).length).toBe(count);

  await shop.must(shop.pay(debt, 200_000));
  expect(await shop.types(admin)).not.toContain("debt_overdue");
  // Оплату исправили: долг вернулся, и об этом нужно сообщить снова.
  const [paid] = (await call(admin, "GET", "/finance/transactions?type=payment")).data.items;
  await shop.must(call(admin, "POST", `/finance/transactions/${paid.id}/reverse`, { comment: "Ошибка" }));
  await runChecks(shop.db);
  expect(await shop.types(admin)).toContain("debt_overdue");
});

test("длящееся событие: прочитанное не повторяется и через 90 дней, а закончившееся закрывается", async () => {
  const shop = await createNotices();
  const { admin, manager } = shop.session;
  const contacts = async (session: string) => (await shop.types(session)).filter((type) => type === "contact_due").length;
  await shop.db.update(clients).set({ nextContactOn: today() }).where(eq(clients.id, shop.clientId));
  await runChecks(shop.db);
  expect(await contacts(manager)).toBe(1);
  await shop.db.update(notifications).set({ readAt: new Date(Date.now() - 100 * 86_400_000) });
  await runChecks(shop.db);
  await runChecks(shop.db);
  expect(await contacts(manager)).toBe(0);
  // Клиента передали: напоминание получает новый ответственный.
  await shop.must(call(admin, "POST", `/clients/${shop.clientId}/transfer`, { ownerId: shop.admin.id }));
  await runChecks(shop.db);
  expect([await contacts(admin), await contacts(manager)]).toEqual([1, 0]);
  await shop.db.update(clients).set({ nextContactOn: addDays(today(), 7) });
  await runChecks(shop.db);
  expect(await contacts(admin)).toBe(0);
});

test("наличные дольше суток: отменённая оплата не скрывает старые деньги", async () => {
  const shop = await createNotices();
  const { admin, courier } = shop.session;
  const take = async () => {
    const id = await shop.packed({ paymentPlan: "cash_on_delivery" });
    await shop.must(shop.act(id, "ship"));
    const { deliveries } = await shop.order(id);
    await shop.must(call(courier, "POST", `/deliveries/${deliveries[0].id}/complete`, { recipientType: "client", received: 200_000 }));
  };
  await take();
  await shop.db.execute(sql`set session_replication_role = replica`);
  await shop.db.update(financeTransactions).set({ createdAt: new Date(Date.now() - 2 * 86_400_000) });
  await shop.db.execute(sql`set session_replication_role = origin`);
  await take();
  const [latest] = (await call(admin, "GET", "/finance/transactions?type=payment")).data.items;
  await shop.must(call(admin, "POST", `/finance/transactions/${latest.id}/reverse`, { comment: "Ошибка" }));
  await runChecks(shop.db);
  expect(await shop.inbox(admin)).toEqual(expect.arrayContaining([expect.objectContaining({ type: "cash_held", params: expect.objectContaining({ amount: 200_000 }) })]));
});

test("проверки запускает запрос уведомлений, но не чаще раза в час", async () => {
  const shop = await createNotices();
  await shop.inbox(shop.session.manager);
  const [first] = await shop.db.select().from(jobRuns).where(eq(jobRuns.name, "checks"));
  expect(first?.name).toBe("checks");
  await shop.inbox(shop.session.manager);
  expect((await shop.db.select().from(jobRuns).where(eq(jobRuns.name, "checks")))[0]?.ranAt).toEqual(first?.ranAt);
});

test("прочитать можно только свои уведомления, новые за время просмотра остаются новыми", async () => {
  const shop = await createNotices();
  const { admin, manager } = shop.session;
  await shop.confirmed();
  const [seen] = await shop.inbox(admin);
  await shop.confirmed();
  await shop.must(call(manager, "POST", "/notifications/read", { ids: [seen!.id] }));
  expect(await shop.inbox(admin)).toHaveLength(2);
  expect(await shop.must(call(admin, "POST", "/notifications/read", { upTo: seen!.id }))).toEqual({ unread: 1 });
  expect(await shop.inbox(admin, "all")).toHaveLength(2);
  expect((await call(undefined, "GET", "/notifications")).status).toBe(401);
});

test("передача клиентов: новый ответственный получает одно сообщение с числом", async () => {
  const shop = await createNotices();
  const { admin, manager } = shop.session;
  const id = await shop.addClient({ ownerId: shop.admin.id });
  await shop.must(call(admin, "POST", `/clients/${id}/transfer`, { ownerId: shop.manager.id }));
  expect(await shop.inbox(manager)).toMatchObject([{ type: "client_transferred", href: `/clients/${id}` }]);
});

test("давно не покупал: считается с последней покупки, заказ в работе убирает клиента из списка", async () => {
  const shop = await createNotices();
  const { manager } = shop.session;
  const list = async () => (await call(manager, "GET", "/clients?state=inactive")).data.items.map((row: any) => row.id);
  expect(await list()).toEqual([]);
  await shop.db.update(clients).set({ createdAt: new Date(Date.now() - 100 * 86_400_000) }).where(eq(clients.id, shop.clientId));
  expect(await list()).toEqual([shop.clientId]);
  await shop.create();
  expect(await list()).toEqual([]);
});
