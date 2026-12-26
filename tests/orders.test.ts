import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { bonusTransactions, deliveries, employees, financeTransactions, stockLots, stockMovements } from "@/server/db/schema";
import { calculate, paymentStatus } from "@/server/orders/calc";
import { call } from "./helpers";
import { inDays, item } from "./inventory-helpers";
import { createShop } from "./order-helpers";
import { orderFormData } from "@/server/orders/queries";

describe("расчёт заказа", () => {
  it("делит скидку и баллы по строкам без потери сума", () => {
    const lines = [{ quantity: 3, unitPrice: 33_333 }, { quantity: 1, unitPrice: 99_998 }, { quantity: 7, unitPrice: 1_001 }];
    const result = calculate(lines, { discountAmount: 10_001, bonusSpent: 20_003, deliveryFee: 15_000 });
    const sum = (key: "lineNet" | "lineBonus") => result.lines.reduce((total, line) => total + line[key], 0);
    expect(sum("lineBonus")).toBe(20_003);
    expect(sum("lineNet")).toBe(result.total - 15_000);
  });

  it("не уводит дешёвую строку в минус", () => {
    const lines = Array.from({ length: 10 }, () => ({ quantity: 1, unitPrice: 1 }));
    const result = calculate(lines, { discountAmount: 5, bonusSpent: 3, deliveryFee: 0 });
    expect(result.lines.every((line) => line.lineNet >= 0 && line.lineBonus >= 0)).toBe(true);
    expect(result.lines.reduce((total, line) => total + line.lineNet, 0)).toBe(2);
  });

  it("вычисляет статус оплаты", () => {
    expect([paymentStatus(10, 0), paymentStatus(10, 4), paymentStatus(10, 10), paymentStatus(10, 12), paymentStatus(0, 0)]).toEqual(["unpaid", "partial", "paid", "overpaid", "settled"]);
  });
});

describe("заказ от создания до доставки", () => {
  it("контрольный пример из SPEC", async () => {
    const shop = await createShop({ bonuses: 250_000 });
    const id = await shop.confirmed({
      items: [{ productId: shop.a, quantity: 3 }, { productId: shop.b, quantity: 1 }],
      bonusSpent: 200_000,
      deliveryFee: 30_000,
      paymentPlan: "cash_on_delivery",
    });
    expect(await shop.order(id)).toMatchObject({ total: 830_000, remaining: 830_000, payment: "unpaid" });
    expect((await shop.order(id)).items[0]).toMatchObject({ lineNet: 480_000, lineBonus: 120_000 });
    expect([await shop.stock(shop.a), await shop.bonus()]).toEqual([[10, 3], 50_000]);

    await shop.must(shop.pay(id, 500_000));
    expect(await shop.order(id)).toMatchObject({ remaining: 330_000, payment: "partial" });

    await shop.must(shop.act(id, "pack"));
    await shop.must(shop.act(id, "ship"));
    expect([await shop.stock(shop.a), await shop.stock(shop.b), await shop.bonus()]).toEqual([[7, 0], [4, 0], 50_000]);

    await shop.must(shop.complete(id, { received: 330_000 }));
    expect(await shop.order(id)).toMatchObject({ status: "delivered", remaining: 0, payment: "paid", bonusAccrued: 16_000 });
    expect(await shop.bonus()).toBe(66_000);
  });

  it("черновик ничего не резервирует и удаляется, подтверждённый удалить нельзя", async () => {
    const shop = await createShop();
    const id = await shop.create();
    expect(await shop.stock(shop.a)).toEqual([10, 0]);
    expect((await call(shop.session.manager, "DELETE", `/orders/${id}`)).status).toBe(204);
    expect((await call(shop.session.manager, "GET", `/orders/${id}`)).status).toBe(404);
    expect((await call(shop.session.manager, "DELETE", `/orders/${await shop.confirmed()}`)).status).toBe(409);
  });

  it("цену берёт из каталога и не подтверждает сумму, которую человек не видел", async () => {
    const shop = await createShop();
    const id = await shop.create({ items: [{ productId: shop.a, quantity: 1, unitPrice: 1 }] });
    const { version, total } = await shop.order(id);
    expect(total).toBe(200_000);
    await call(shop.session.admin, "PATCH", `/products/${shop.a}`, { salePrice: 210_000 });
    const old = await call(shop.session.manager, "POST", `/orders/${id}/confirm`, { version, total });
    expect([old.status, old.data.code]).toEqual([409, "order_total_changed"]);
    await shop.must(shop.act(id, "confirm"));
    expect(await shop.order(id)).toMatchObject({ total: 210_000, remaining: 210_000 });
  });

  it("прежняя цена остаётся в подтверждённом заказе", async () => {
    const shop = await createShop();
    const id = await shop.confirmed();
    await call(shop.session.admin, "PATCH", `/products/${shop.a}`, { salePrice: 900_000 });
    const { version } = await shop.order(id);
    const { clientId: _, ...form } = shop.form({ items: [{ productId: shop.a, quantity: 2 }] });
    await shop.must(call(shop.session.manager, "PATCH", `/orders/${id}`, { version, ...form }));
    expect(await shop.order(id)).toMatchObject({ total: 400_000, remaining: 400_000 });
  });

  it("изменение до отправки пересчитывает резерв, начисление и баллы", async () => {
    const shop = await createShop({ bonuses: 100_000 });
    const id = await shop.confirmed({ items: [{ productId: shop.a, quantity: 4 }], bonusSpent: 100_000 });
    await shop.must(shop.pay(id, 700_000));
    const { version } = await shop.order(id);
    const { clientId: _, ...form } = shop.form({ items: [{ productId: shop.b, quantity: 1 }], bonusSpent: 40_000 });
    await shop.must(call(shop.session.manager, "PATCH", `/orders/${id}`, { version, ...form }));
    expect([await shop.stock(shop.a), await shop.stock(shop.b), await shop.bonus()]).toEqual([[10, 0], [5, 1], 60_000]);
    expect(await shop.order(id)).toMatchObject({ charged: 360_000, received: 700_000, payment: "overpaid", remaining: -340_000 });
    const stale = await call(shop.session.manager, "PATCH", `/orders/${id}`, { version, ...form });
    expect([stale.status, stale.data.code]).toEqual([409, "order_changed"]);
  });

  it("отмена снимает резерв, возвращает баллы и показывает деньги к возврату", async () => {
    const shop = await createShop({ bonuses: 60_000 });
    const id = await shop.confirmed({ bonusSpent: 60_000 });
    await shop.must(shop.pay(id, 140_000));
    expect((await shop.act(id, "cancel")).status).toBe(400);
    expect((await shop.must(shop.act(id, "cancel", { reason: "Клиент передумал" }))).toRefund).toBe(140_000);
    expect([await shop.stock(shop.a), await shop.bonus()]).toEqual([[10, 0], 60_000]);

    const refund = (session: string, amount: number) => call(session, "POST", `/orders/${id}/refunds`, { amount, method: "cash" });
    expect((await refund(shop.session.manager, 140_000)).status).toBe(403);
    expect((await refund(shop.session.admin, 140_001)).status).toBe(409);
    await shop.must(refund(shop.session.admin, 140_000));
    expect(await shop.order(id)).toMatchObject({ status: "cancelled", payment: "settled", remaining: 0 });
    // Продажа и её отмена — две записи, исходная не меняется.
    const rows = await shop.db.select().from(financeTransactions).where(eq(financeTransactions.orderId, id));
    expect(rows.map((row) => row.type).sort()).toEqual(["charge", "charge_reversal", "payment", "refund"]);
  });
});

describe("связь со складом", () => {
  it("не подтверждает заказ, если товара не хватает, и не меняет ничего", async () => {
    const shop = await createShop({ bonuses: 500_000 });
    const id = await shop.create({ items: [{ productId: shop.a, quantity: 2 }, { productId: shop.b, quantity: 6 }], bonusSpent: 100_000 });
    const failed = await shop.act(id, "confirm");
    expect([failed.status, failed.data.code]).toEqual([409, "not_enough_stock"]);
    expect(failed.data.message).toContain("Товар BB-1");
    expect([await shop.stock(shop.a), await shop.stock(shop.b), await shop.bonus()]).toEqual([[10, 0], [5, 0], 500_000]);
    expect(await shop.order(id)).toMatchObject({ status: "draft", charged: 0, events: [] });
  });

  it("два заказа на последний товар: подтверждается только один", async () => {
    const shop = await createShop({ stockA: 1 });
    const ids = [await shop.create(), await shop.create()];
    const results = await Promise.all(ids.map((id) => shop.act(id, "confirm")));
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(await shop.stock(shop.a)).toEqual([1, 1]);
  });

  it("берёт сначала партию с более ранним сроком и запоминает себестоимость", async () => {
    const shop = await createShop({ stockA: 4 });
    await shop.receive([item(shop.a, 6, 150_000, 300)]);
    const id = await shop.packed({ items: [{ productId: shop.a, quantity: 5 }] });
    await shop.must(shop.pay(id, 1_000_000));
    await shop.must(shop.act(id, "ship"));
    const lots = await shop.lotsOf(shop.a);
    expect(lots.map((lot: any) => lot.remaining)).toEqual([5]);
    // (4 × 100 000 + 6 × 150 000) / 10 = 130 000
    expect(await shop.order(id)).toMatchObject({ cost: 650_000, profit: 350_000 });
    expect(await shop.order(id, shop.session.manager)).not.toHaveProperty("cost");
    expect(JSON.stringify(await shop.order(id, shop.session.manager))).not.toMatch(/unitCost|profit|130000/);
  });

  it("не отправляет просроченное, пока учёт сроков включён", async () => {
    const shop = await createShop({ stockA: 4 });
    await shop.receive([item(shop.a, 6, 100_000, 300)]);
    const id = await shop.packed({ items: [{ productId: shop.a, quantity: 5 }] });
    await shop.must(shop.pay(id, 1_000_000));
    await shop.db.update(stockLots).set({ expiresOn: inDays(-1) }).where(eq(stockLots.expiresOn, inDays(100)));
    await shop.must(shop.act(id, "ship"));
    expect((await shop.lotsOf(shop.a)).map((lot: any) => lot.remaining).sort()).toEqual([1, 4]);

    const next = await shop.create({ items: [{ productId: shop.a, quantity: 2 }] });
    expect((await shop.act(next, "confirm")).status).toBe(409);
    await call(shop.session.admin, "PATCH", "/settings", { expiryTracking: false });
    await shop.must(shop.act(next, "confirm"));
  });

  it("не отправляет заказ, если обещанный товар просрочился", async () => {
    const shop = await createShop();
    const id = await shop.packed();
    await shop.must(shop.pay(id, 200_000));
    await shop.db.update(stockLots).set({ expiresOn: inDays(-1) });
    expect((await shop.act(id, "ship")).data.code).toBe("not_enough_stock");
    expect(await shop.stock(shop.a)).toEqual([10, 1]);
  });

  it("сумма движений равна остатку, резерву и количеству в пути", async () => {
    const shop = await createShop();
    const id = await shop.packed({ items: [{ productId: shop.a, quantity: 3 }] });
    await shop.must(shop.pay(id, 600_000));
    await shop.must(shop.act(id, "ship"));
    await shop.confirmed({ items: [{ productId: shop.a, quantity: 2 }] });
    const [sums] = await shop.db
      .select({ onHand: sql<number>`sum(${stockMovements.onHandDelta})`.mapWith(Number), reserved: sql<number>`sum(${stockMovements.reservedDelta})`.mapWith(Number), inTransit: sql<number>`sum(${stockMovements.inTransitDelta})`.mapWith(Number) })
      .from(stockMovements)
      .where(eq(stockMovements.productId, shop.a));
    expect([sums!.onHand, sums!.reserved, sums!.inTransit, 0]).toEqual(await shop.states(shop.a));
    expect(await shop.states(shop.a)).toEqual([7, 2, 3, 0]);
  });
});

describe("оплата и долг", () => {
  it("отправляет в долг ровно до лимита", async () => {
    const shop = await createShop({ creditLimit: 300_000 });
    const items = [{ productId: shop.b, quantity: 2 }];
    // Часть клиент платит сразу, поэтому в долг переводится уже частично оплаченный заказ.
    const id = await shop.packed({ items });
    const toCredit = async () => {
      const { clientId: _, ...form } = shop.form({ items, paymentPlan: "credit" });
      return call(shop.session.manager, "PATCH", `/orders/${id}`, { ...form, version: (await shop.order(id)).version });
    };
    await shop.must(shop.pay(id, 499_999));
    const denied = await toCredit();
    expect([denied.status, denied.data.code]).toEqual([409, "credit_limit"]);
    expect((await shop.order(id)).paymentPlan).toBe("prepaid");
    await shop.must(shop.pay(id, 1));
    await shop.must(toCredit());
    await shop.must(shop.act(id, "ship"));
    // Долг по первому заказу уже занял весь лимит.
    const second = await shop.create({ paymentPlan: "credit" });
    expect((await shop.act(second, "confirm")).data.code).toBe("credit_limit");
  });

  it("свободный лимит: пример из SPEC", async () => {
    const shop = await createShop({ creditLimit: 1_000_000, stockA: 20 });
    const { admin, manager } = shop.session;
    const credit = (quantity: number, extra = {}) => ({ items: [{ productId: shop.a, quantity }], paymentPlan: "credit", ...extra });
    const free = async () => {
      const { creditLimit, creditUsed } = (await orderFormData(shop.db, shop.admin)).clients.find((client) => client.id === shop.clientId)!;
      return creditLimit - creditUsed;
    };
    const giveBack = async (orderId: string, quantity: number) => {
      const [line] = (await shop.order(orderId)).items;
      const { id } = await shop.must(call(manager, "POST", "/returns", { orderId, reason: "not_needed", items: [{ orderItemId: line.id, quantity }] }));
      await shop.must(call(admin, "POST", `/returns/${id}/approve`, {}));
      const [row] = (await call(admin, "GET", `/returns/${id}`)).data.items;
      return shop.must(call(admin, "POST", `/returns/${id}/complete`, { items: [{ id: row.id, good: quantity, damaged: 0 }] }));
    };
    const first = await shop.confirmed(credit(4));
    expect(await free()).toBe(200_000);
    await shop.must(shop.act(first, "pack"));
    await shop.must(shop.act(first, "ship"));
    await shop.must(shop.complete(first));
    expect(await free()).toBe(200_000);
    await shop.must(shop.pay(first, 300_000));
    expect(await free()).toBe(500_000);
    await giveBack(first, 1);
    expect(await free()).toBe(700_000);
    const second = await shop.confirmed(credit(2));
    expect(await free()).toBe(300_000);
    const third = await shop.create(credit(2, { discountAmount: 20_000 }), admin);
    const denied = await shop.act(third, "confirm");
    expect([denied.data.code, await free()]).toEqual(["credit_limit", 300_000]);
    // Второй возврат больше долга: излишек к возврату, занимает лимит только второй заказ.
    expect((await giveBack(first, 2)).toRefund).toBe(100_000);
    expect(await free()).toBe(600_000);
    // Переплата одного заказа не закрывает долг другого.
    await shop.must(shop.act(second, "pack"));
    await shop.must(shop.act(second, "ship"));
    expect((await shop.order(third)).client.money).toMatchObject({ debt: 400_000, committed: 0 });
  });

  it("лимит проверяется при увеличении заказа в долг и перед отправкой, если его уменьшили", async () => {
    const shop = await createShop({ creditLimit: 400_000 });
    const { admin, manager } = shop.session;
    const id = await shop.packed({ paymentPlan: "credit", items: [{ productId: shop.a, quantity: 2 }] });
    const change = async (quantity: number) => {
      const { clientId: _, ...form } = shop.form({ paymentPlan: "credit", items: [{ productId: shop.a, quantity }] });
      return call(manager, "PATCH", `/orders/${id}`, { ...form, version: (await shop.order(id)).version });
    };
    expect((await change(3)).data.code).toBe("credit_limit");
    expect(await shop.stock(shop.a)).toEqual([10, 2]);
    await shop.must(call(admin, "PATCH", `/clients/${shop.clientId}`, { creditLimit: 100_000, version: 1 }));
    // Уменьшить заказ можно, даже если он всё ещё больше нового лимита. Отправить нельзя.
    await shop.must(change(1));
    expect((await shop.act(id, "ship")).data.code).toBe("order_over_limit");
  });

  it("требует полной оплаты при предоплате", async () => {
    const shop = await createShop({ creditLimit: 1_000_000 });
    const id = await shop.packed();
    expect((await shop.act(id, "ship")).data.code).toBe("order_not_paid");
  });

  it("не принимает больше остатка, не принимает по черновику и не записывает оплату дважды", async () => {
    const shop = await createShop();
    const draft = await shop.create();
    expect((await shop.pay(draft, 1_000)).status).toBe(409);
    const id = await shop.confirmed();
    expect((await shop.pay(id, 200_001)).status).toBe(409);
    const [first, second] = [await shop.pay(id, 50_000, "cash", "same"), await shop.pay(id, 50_000, "cash", "same")];
    expect(second.data).toEqual(first.data);
    expect((await shop.order(id)).received).toBe(50_000);
  });

  it("начисляет баллы один раз, когда заказ и доставлен, и оплачен", async () => {
    const shop = await createShop({ creditLimit: 500_000 });
    const id = await shop.packed({ paymentPlan: "credit" });
    await shop.must(shop.act(id, "ship"));
    await shop.must(shop.complete(id));
    expect([await shop.bonus(), (await shop.order(id)).payment]).toEqual([0, "unpaid"]);
    await shop.must(shop.pay(id, 150_000));
    expect(await shop.bonus()).toBe(0);
    expect((await shop.must(shop.pay(id, 50_000))).bonus).toBe(4_000);
    expect(await shop.bonus()).toBe(4_000);
  });

  it("недоплату курьеру разрешает только в пределах лимита", async () => {
    const shop = await createShop({ creditLimit: 50_000 });
    const id = await shop.packed({ paymentPlan: "cash_on_delivery" });
    await shop.must(shop.act(id, "ship"));
    expect((await shop.complete(id, { received: 149_999 })).status).toBe(409);
    expect((await shop.complete(id, { received: 200_001 })).status).toBe(409);
    await shop.must(shop.complete(id, { received: 150_000 }));
    expect(await shop.order(id)).toMatchObject({ remaining: 50_000, payment: "partial" });
  });

  it("наличные числятся за курьером, пока администратор не примет их в кассу", async () => {
    const shop = await createShop();
    const { admin, courier, manager } = shop.session;
    const id = await shop.packed({ paymentPlan: "cash_on_delivery" });
    await shop.must(shop.act(id, "ship"));
    await shop.must(shop.complete(id, { received: 200_000 }, courier));
    const held = async () => (await call(admin, "GET", "/finance/summary")).data.courierCash;
    expect(await held()).toBe(200_000);
    const hand = (session: string, amount: number) => call(session, "POST", "/cash-handovers", { courierId: shop.courier.id, amount });
    expect((await hand(manager, 1)).status).toBe(403);
    expect((await hand(admin, 200_001)).status).toBe(409);
    await shop.must(hand(admin, 200_000));
    expect(await held()).toBe(0);
    expect((await shop.order(id)).payment).toBe("paid");
  });

  it("оплату, которую уже вернули, нельзя отменить раньше возврата", async () => {
    const shop = await createShop();
    const { admin } = shop.session;
    const id = await shop.confirmed();
    await shop.must(shop.pay(id, 200_000));
    await shop.must(shop.act(id, "cancel", { reason: "Передумали" }));
    await shop.must(call(admin, "POST", `/orders/${id}/refunds`, { amount: 200_000, method: "cash" }));
    const reverse = async (type: string) => {
      const row = (await shop.order(id)).transactions.find((item: any) => item.type === type);
      return call(admin, "POST", `/finance/transactions/${row.id}/reverse`, { comment: "Ошибка" });
    };
    expect((await reverse("payment")).status).toBe(409);
    await shop.must(reverse("refund"));
    await shop.must(reverse("payment"));
    expect(await shop.order(id)).toMatchObject({ received: 0, remaining: 0 });
  });

  it("исправление денег, которые курьер уже сдал, не уводит его в минус", async () => {
    const shop = await createShop();
    const { admin } = shop.session;
    const id = await shop.packed({ paymentPlan: "cash_on_delivery" });
    await shop.must(shop.act(id, "ship"));
    await shop.must(shop.complete(id, { received: 200_000 }));
    await shop.must(call(admin, "POST", "/cash-handovers", { courierId: shop.courier.id, amount: 200_000 }));
    const row = (await shop.order(id)).transactions.find((item: any) => item.type === "payment");
    await shop.must(call(admin, "POST", `/finance/transactions/${row.id}/reverse`, { comment: "Ошибка" }));
    expect((await call(admin, "GET", "/finance/summary")).data.courierCash).toBe(0);
    expect((await shop.order(id)).remaining).toBe(200_000);
  });

  it("операции находятся по салону, клиенту и номеру заказа", async () => {
    const shop = await createShop();
    const id = await shop.confirmed({ clientId: await shop.addClient({ fullName: "Проба Имя", salon: "Салон Ойдин" }) });
    await shop.confirmed();
    const { number } = await shop.order(id);
    for (const q of ["ойдин", "проба", number]) {
      const { items } = (await call(shop.session.admin, "GET", `/finance/transactions?q=${encodeURIComponent(q)}`)).data;
      expect(items.map((row: any) => row.orderNumber), q).toEqual([number]);
    }
  });

  it("ошибочную оплату исправляет обратной записью один раз", async () => {
    const shop = await createShop();
    const id = await shop.confirmed();
    await shop.must(shop.pay(id, 70_000));
    const payment = (await shop.order(id)).transactions.find((row: any) => row.type === "payment");
    const reverse = (session: string) => call(session, "POST", `/finance/transactions/${payment.id}/reverse`, { comment: "Не тот заказ" });
    expect((await reverse(shop.session.manager)).status).toBe(403);
    await shop.must(reverse(shop.session.admin));
    expect((await reverse(shop.session.admin)).status).toBe(409);
    expect(await shop.order(id)).toMatchObject({ received: 0, payment: "unpaid" });
  });

  it("историю денег, баллов и заказа нельзя изменить даже в базе", async () => {
    const shop = await createShop({ bonuses: 10 });
    await shop.must(shop.pay(await shop.confirmed(), 10));
    for (const table of ["finance_transactions", "bonus_transactions", "order_events", "cash_handovers"]) {
      await expect(shop.db.execute(sql.raw(`delete from ${table}`))).rejects.toThrow();
    }
  });
});

describe("баллы", () => {
  it("не больше 30% и не больше баланса", async () => {
    const shop = await createShop({ bonuses: 50_000 });
    const tryBonus = (bonusSpent: number) => call(shop.session.manager, "POST", "/orders", shop.form({ bonusSpent }));
    expect((await tryBonus(60_001)).status).toBe(400);
    expect((await tryBonus(50_001)).status).toBe(409);
    expect((await tryBonus(50_000)).status).toBe(201);
  });

  it("сгорают через срок, если их не потратили", async () => {
    const shop = await createShop();
    const add = (delta: number, createdAt: Date) => shop.db.insert(bonusTransactions).values({ clientId: shop.clientId, type: "manual", delta, actorId: shop.admin.id, createdAt });
    const old = new Date();
    old.setFullYear(old.getFullYear() - 1, old.getMonth(), old.getDate() - 2);
    await add(100_000, old);
    await add(-30_000, new Date());
    await add(5_000, new Date());
    expect(await shop.bonus()).toBe(5_000);
    // Следующая операция записывает сгорание в историю.
    await shop.must(call(shop.session.admin, "POST", `/clients/${shop.clientId}/bonuses/adjust`, { delta: 1_000, comment: "Подарок" }));
    const { items, balance } = (await call(shop.session.admin, "GET", `/clients/${shop.clientId}/bonuses`)).data;
    expect([balance, items[0].balance]).toEqual([6_000, 6_000]);
    expect(items.find((row: any) => row.type === "expire").delta).toBe(-70_000);
  });

  it("вручную баллы меняет только администратор и не ниже нуля", async () => {
    const shop = await createShop();
    const adjust = (session: string, delta: number) => call(session, "POST", `/clients/${shop.clientId}/bonuses/adjust`, { delta, comment: "Проверка" });
    expect((await adjust(shop.session.manager, 10)).status).toBe(403);
    expect((await adjust(shop.session.admin, -10)).status).toBe(409);
  });
});

describe("права на заказы", () => {
  it("менеджер не видит чужие заказы и не даёт скидку без разрешения", async () => {
    const shop = await createShop();
    const { admin, manager } = shop.session;
    const foreignClient = await shop.addClient({ ownerId: shop.admin.id });
    const foreign = await shop.create({ clientId: foreignClient }, admin);
    expect((await call(manager, "GET", `/orders/${foreign}`)).status).toBe(404);
    expect((await call(manager, "POST", `/orders/${foreign}/confirm`, { version: 1, total: 200_000 })).status).toBe(404);
    expect((await call(manager, "POST", `/orders/${foreign}/payments`, { amount: 1, method: "cash" })).status).toBe(404);
    expect((await call(manager, "GET", "/orders?state=all")).data.items).toEqual([]);
    expect((await call(manager, "GET", `/clients/${foreignClient}/orders`)).status).toBe(404);
    expect((await call(manager, "GET", `/clients/${foreignClient}/bonuses`)).status).toBe(404);
    expect((await call(manager, "GET", `/clients/${foreignClient}/transactions`)).status).toBe(404);
    expect((await call(manager, "POST", "/orders", shop.form({ clientId: foreignClient }))).status).toBe(404);

    expect((await call(manager, "POST", "/orders", shop.form({ discountAmount: 1 }))).status).toBe(400);
    await call(admin, "PATCH", "/settings", { managerDiscountPercent: 5 });
    expect((await call(manager, "POST", "/orders", shop.form({ discountAmount: 10_000 }))).status).toBe(201);
    expect((await call(manager, "POST", "/orders", shop.form({ discountAmount: 10_001 }))).status).toBe(400);
  });

  it("курьеру закрыты заказы и финансы, открыта только своя доставка", async () => {
    const shop = await createShop();
    const { courier, admin, manager } = shop.session;
    const id = await shop.packed({ paymentPlan: "cash_on_delivery" });
    await shop.must(shop.act(id, "ship"));
    for (const url of ["/orders", `/orders/${id}`, "/finance/summary", "/finance/transactions", "/finance/debts", `/clients/${shop.clientId}/bonuses`]) {
      expect((await call(courier, "GET", url)).status, url).toBe(403);
    }
    for (const url of ["/finance/summary", "/finance/transactions", "/finance/debts"]) expect((await call(manager, "GET", url)).status, url).toBe(403);
    expect((await shop.complete(id, { received: 200_000 }, manager)).status).toBe(403);

    const other = { fullName: "Другой Курьер", position: "Курьер", login: "courier2", passwordHash: "x", role: "employee", jobType: "courier" } as const;
    const [stranger] = await shop.db.insert(employees).values(other).returning();
    await shop.db.update(deliveries).set({ courierId: stranger!.id });
    expect((await shop.complete(id, { received: 200_000 }, courier)).status).toBe(404);
    await shop.must(shop.complete(id, { received: 200_000 }, admin));
  });

  it("вместе с клиентом переходят активные заказы, завершённые остаются", async () => {
    const shop = await createShop({ creditLimit: 1_000_000 });
    const { admin, manager } = shop.session;
    const done = await shop.packed({ paymentPlan: "credit" });
    await shop.must(shop.act(done, "ship"));
    await shop.must(shop.complete(done));
    const active = await shop.confirmed();
    await shop.must(call(admin, "POST", `/clients/${shop.clientId}/transfer`, { ownerId: shop.admin.id }));
    expect((await call(manager, "GET", `/orders/${active}`)).status).toBe(404);
    expect(await shop.order(done, manager)).toMatchObject({ canEdit: true, client: { money: null } });
    expect((await shop.order(active)).events[0].type).toBe("transferred");
  });

  it("клиента с открытым заказом или долгом нельзя убрать в архив", async () => {
    const shop = await createShop({ creditLimit: 1_000_000 });
    const archive = () => call(shop.session.admin, "PATCH", `/clients/${shop.clientId}`, { status: "archived" });
    const id = await shop.packed({ paymentPlan: "credit" });
    expect((await archive()).status).toBe(409);
    await shop.must(shop.act(id, "ship"));
    await shop.must(shop.complete(id));
    expect((await archive()).status).toBe(409);
    await shop.must(shop.pay(id, 200_000));

    const cancelled = await shop.confirmed();
    await shop.must(shop.pay(cancelled, 50_000));
    await shop.must(shop.act(cancelled, "cancel", { reason: "Передумали" }));
    expect((await archive()).status).toBe(409);
    await shop.must(call(shop.session.admin, "POST", `/orders/${cancelled}/refunds`, { amount: 50_000, method: "cash" }));
    expect((await archive()).status).toBe(200);
  });

  it("скидку администратора менеджер сохраняет только в той же доле", async () => {
    const shop = await createShop();
    const { admin, manager } = shop.session;
    const items = (quantity: number) => [{ productId: shop.a, quantity }];
    const id = await shop.create({ items: items(5), discountAmount: 500_000 }, admin);
    await shop.must(shop.act(id, "confirm"));
    const edit = async (quantity: number, discountAmount: number) => {
      const { clientId: _, ...form } = shop.form({ items: items(quantity), discountAmount, version: (await shop.order(id)).version });
      return call(manager, "PATCH", `/orders/${id}`, form);
    };
    expect((await edit(3, 500_000)).data.fields.discountAmount).toContain("300");
    await shop.must(edit(3, 300_000));
    expect((await edit(5, 500_000)).status).toBe(400);
    await shop.must(edit(5, 300_000));
  });

  it("номер чужого заказа не виден менеджеру в движениях товара", async () => {
    const shop = await createShop();
    const { admin, manager } = shop.session;
    const own = await shop.confirmed();
    const foreign = await shop.create({ clientId: await shop.addClient({ ownerId: shop.admin.id }) }, admin);
    await shop.must(shop.act(foreign, "confirm", {}, admin));
    const numbers = async (session: string) => (await call(session, "GET", `/products/${shop.a}/movements`)).data.items.map((row: any) => row.orderNumber);
    const [ownNumber, foreignNumber] = [(await shop.order(own)).number, (await shop.order(foreign)).number];
    expect(await numbers(admin)).toEqual([foreignNumber, ownNumber, null]);
    expect(await numbers(manager)).toEqual([null, ownNumber, null]);
  });
});
