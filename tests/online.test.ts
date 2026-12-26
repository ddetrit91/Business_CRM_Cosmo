import { afterEach, describe, expect, it } from "vitest";
import { onlinePayments, providerEvents, refunds } from "@/server/db/schema";
import { assertTestKey, replaceProvider } from "@/server/payments/provider";
import { reconcilePayments } from "@/server/payments/service";
import { call } from "./helpers";
import { createFakeStripe } from "./online-helpers";
import { createShop } from "./order-helpers";

async function start() {
  const shop = await createShop();
  const stripe = createFakeStripe();
  const { manager, admin } = shop.session;
  const link = (id: string, amount = 200_000, session = manager, key?: string) => call(session, "POST", `/orders/${id}/payment-links`, { amount }, key);
  const refund = (id: string, amount: number, key?: string) => call(admin, "POST", `/orders/${id}/refunds`, { amount, method: "online" }, key);
  /** Подтверждённый заказ на 200 000 сум, оплаченный по ссылке. */
  async function paid() {
    const id = await shop.confirmed();
    await shop.must(link(id));
    expect(await stripe.send("checkout.session.completed", stripe.pay(stripe.last()))).toBe(200);
    return id;
  }
  const notices = async (session: string) => (await call(session, "GET", "/notifications")).data.items.map((item: { type: string }) => item.type) as string[];
  return { ...shop, stripe, link, refund, paid, notices };
}

afterEach(() => replaceProvider(null));

describe("Ссылка на оплату", () => {
  it("засчитывается только по сообщению Stripe и один раз", async () => {
    const { confirmed, link, must, order, stripe, db, notices, session } = await start();
    const id = await confirmed();
    const created = await must(link(id));
    expect(created).toMatchObject({ status: "active", amount: 200_000 });
    // Stripe считает в сотых долях, а персональных данных не получает.
    const { form } = stripe.state.requests[0]!;
    expect(form.get("line_items[0][price_data][unit_amount]")).toBe("20000000");
    expect(form.toString()).not.toContain("998");
    expect((await order(id)).remaining).toBe(200_000);

    const page = stripe.pay(stripe.last());
    expect(await stripe.send("checkout.session.completed", page, { id: "evt_same" })).toBe(200);
    expect(await stripe.send("checkout.session.completed", page, { id: "evt_same" })).toBe(200);
    expect(await stripe.send("checkout.session.completed", page)).toBe(200);
    const after = await order(id);
    expect(after).toMatchObject({ remaining: 0, payment: "paid" });
    expect(after.transactions.filter((row: { method: string }) => row.method === "online")).toHaveLength(1);
    expect(await db.select().from(providerEvents)).toHaveLength(2);
    // Узнают и ответственный, и администратор, каждый по одному разу.
    for (const person of [session.manager, session.admin]) expect((await notices(person)).filter((type) => type === "online_paid")).toHaveLength(1);
  });

  it("не принимает сообщение с чужой подписью", async () => {
    const { confirmed, link, must, order, stripe, db } = await start();
    const id = await confirmed();
    await must(link(id));
    expect(await stripe.send("checkout.session.completed", stripe.pay(stripe.last()), { secret: "whsec_wrong" })).toBe(400);
    expect((await order(id)).remaining).toBe(200_000);
    expect(await db.select().from(providerEvents)).toHaveLength(0);
  });

  it("после отказа карты остаётся открытой, а оплата проходит со второй попытки", async () => {
    const { confirmed, link, must, order, stripe } = await start();
    const id = await confirmed();
    await must(link(id));
    const page = stripe.last();
    await stripe.send("payment_intent.payment_failed", { object: "payment_intent", metadata: page.metadata, last_payment_error: { code: "card_declined", decline_code: "insufficient_funds" } });
    const failed = await order(id);
    expect(failed.remaining).toBe(200_000);
    expect(failed.online.links[0]).toMatchObject({ status: "active", problem: "insufficient_funds" });
    await stripe.send("checkout.session.completed", stripe.pay(page));
    expect((await order(id)).remaining).toBe(0);
  });

  it("одна на заказ, не больше остатка и только для своего заказа", async () => {
    const { confirmed, create, link, session, stripe } = await start();
    const id = await confirmed();
    expect((await link(id, 200_001)).status).toBe(409);
    expect((await link(id, 200_000, session.courier)).status).toBe(403);
    expect((await link(await create())).status).toBe(409);
    const foreign = await confirmed();
    expect((await link(id, 200_000, session.manager, "11111111-1111-4111-8111-111111111111")).status).toBe(201);
    expect((await link(id, 200_000, session.manager, "11111111-1111-4111-8111-111111111111")).status).toBe(201);
    expect(stripe.sessions.size).toBe(1);
    expect((await link(id)).data.code).toBe("online_link_exists");
    expect((await link(foreign)).status).toBe(201);
  });

  it("закрывается, когда заказ оплатили наличными или отменили", async () => {
    const { confirmed, link, must, pay, act, order, stripe } = await start();
    const first = await confirmed();
    await must(link(first));
    await must(pay(first, 50_000));
    expect(stripe.last().status).toBe("expired");
    expect((await order(first)).online.links[0].status).toBe("closed");

    const second = await confirmed();
    await must(link(second));
    await must(act(second, "cancel", { reason: "Клиент передумал" }));
    expect(stripe.last().status).toBe("expired");
  });

  it("оплата отменённого заказа записывается и ждёт возврата", async () => {
    const { confirmed, link, must, act, order, refund, stripe, notices, session } = await start();
    const id = await confirmed();
    await must(link(id));
    // Клиент заплатил за мгновение до отмены: закрыть страницу уже нельзя.
    const page = stripe.pay(stripe.last());
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    expect(await order(id)).toMatchObject({ status: "cancelled", remaining: -200_000 });
    await stripe.send("checkout.session.completed", page);
    expect((await order(id)).remaining).toBe(-200_000);
    expect(await notices(session.admin)).toContain("refund_due");
    await must(refund(id, 200_000));
    expect((await order(id)).remaining).toBe(0);
  });

  it("если Stripe недоступен, заказ работает и ссылку можно создать снова", async () => {
    const { confirmed, link, order, stripe, pay, must } = await start();
    const id = await confirmed();
    stripe.state.isDown = true;
    expect((await link(id)).status).toBe(502);
    expect((await order(id)).online.links[0]).toMatchObject({ status: "failed", problem: "not_created" });
    await must(pay(id, 50_000));
    stripe.state.isDown = false;
    expect((await link(id, 150_000)).status).toBe(201);
  }, 15_000);

  it("после сбоя та же форма создаёт ссылку, а не повторяет ошибку", async () => {
    const { confirmed, link, stripe, session } = await start();
    const id = await confirmed();
    const key = "33333333-3333-4333-8333-333333333333";
    stripe.state.isDown = true;
    expect((await link(id, 200_000, session.manager, key)).status).toBe(502);
    stripe.state.isDown = false;
    expect((await link(id, 150_000, session.manager, key)).data.status).toBe("active");
  }, 15_000);

  it("закрывается, если заказ оплатили, пока Stripe отвечал", async () => {
    const { confirmed, link, must, pay, stripe } = await start();
    const id = await confirmed();
    stripe.state.beforeReply = async () => void (await must(pay(id, 200_000)));
    expect((await must(link(id))).status).toBe("closed");
    expect(stripe.last().status).toBe("expired");
  });

  it("о переплате по своей ссылке узнаёт и сам администратор", async () => {
    const { confirmed, link, must, act, stripe, notices, session } = await start();
    const id = await confirmed();
    await must(link(id, 200_000, session.admin));
    const page = stripe.pay(stripe.last());
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    await stripe.send("checkout.session.completed", page);
    expect(await notices(session.admin)).toContain("refund_due");
  });

  it("чужая страница оплаты с номером нашей ссылки не засчитывается", async () => {
    const { confirmed, link, must, order, stripe } = await start();
    const id = await confirmed();
    await must(link(id));
    await stripe.send("checkout.session.completed", { ...stripe.pay({ ...stripe.last() }), id: "cs_test_foreign" });
    expect((await order(id)).remaining).toBe(200_000);
  });

  it("открытый заказ сам узнаёт об оплате, даже если сообщение Stripe ещё не дошло", async () => {
    const { confirmed, link, must, order, stripe, notices, session } = await start();
    const id = await confirmed();
    const created = await must(link(id));
    const ask = (person = session.manager) => call(person, "POST", `/payment-links/${created.id}/refresh`, {});
    expect((await must(ask())).status).toBe("active");
    const page = stripe.pay(stripe.last());
    expect((await must(ask())).status).toBe("succeeded");
    // Повторный вопрос и опоздавшее сообщение ничего не добавляют.
    await must(ask(session.admin));
    expect(await stripe.send("checkout.session.completed", page)).toBe(200);
    const after = await order(id);
    expect(after).toMatchObject({ remaining: 0, payment: "paid" });
    expect(after.transactions.filter((row: { method: string }) => row.method === "online")).toHaveLength(1);
    for (const person of [session.manager, session.admin]) expect((await notices(person)).filter((type) => type === "online_paid")).toHaveLength(1);
  });

  it("раз в час находит оплату, сообщение о которой не дошло", async () => {
    const { confirmed, link, must, order, stripe, db } = await start();
    const id = await confirmed();
    await must(link(id));
    stripe.pay(stripe.last());
    await reconcilePayments(db);
    await reconcilePayments(db);
    expect((await order(id)).remaining).toBe(0);
  });
});

describe("Возврат на карту", () => {
  it("возвращает часть денег один раз и не больше оплаченного", async () => {
    const { paid, act, must, order, refund, stripe } = await start();
    const id = await paid();
    expect((await refund(id, 1)).status).toBe(409);
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    const key = "22222222-2222-4222-8222-222222222222";
    await must(refund(id, 80_000, key));
    await must(refund(id, 80_000, key));
    expect((await order(id)).remaining).toBe(-120_000);
    expect(stripe.refunds.size).toBe(1);
    expect((await refund(id, 120_001)).status).toBe(409);
    await stripe.send("refund.updated", [...stripe.refunds.values()][0]!);
    expect((await order(id)).remaining).toBe(-120_000);
  });

  it("пока банк думает, те же деньги нельзя вернуть наличными, а после отказа можно", async () => {
    const { paid, act, must, order, refund, stripe, session, notices } = await start();
    const id = await paid();
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    stripe.state.refundStatus = "pending";
    expect((await must(refund(id, 200_000))).status).toBe("pending");
    const cash = () => call(session.admin, "POST", `/orders/${id}/refunds`, { amount: 200_000, method: "cash" });
    expect((await cash()).status).toBe(409);
    await stripe.send("refund.failed", { ...[...stripe.refunds.values()][0]!, status: "failed", failure_reason: "expired_or_canceled_card" });
    expect((await order(id)).remaining).toBe(-200_000);
    expect(await notices(session.admin)).toContain("online_refund_failed");
    expect((await cash()).status).toBe(201);
  });

  it("потерянный ответ не приводит ко второму возврату", async () => {
    const { paid, act, must, order, refund, stripe, db } = await start();
    const id = await paid();
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    stripe.state.isDown = true;
    expect((await must(refund(id, 200_000))).status).toBe("pending");
    stripe.state.isDown = false;
    await db.update(refunds).set({ createdAt: new Date(Date.now() - 3_600_000) });
    await reconcilePayments(db);
    await reconcilePayments(db);
    expect((await order(id)).remaining).toBe(0);
    expect(stripe.refunds.size).toBe(1);
  }, 15_000);

  it("окончательный отказ сразу освобождает деньги для другого способа", async () => {
    const { paid, act, must, order, refund, stripe, session, notices } = await start();
    const id = await paid();
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    stripe.state.isRefundRejected = true;
    expect((await must(refund(id, 200_000))).status).toBe("failed");
    expect((await order(id)).online).toMatchObject({ refundable: 200_000, refundableOnline: 200_000 });
    expect(await notices(session.admin)).toContain("online_refund_failed");
    expect((await call(session.admin, "POST", `/orders/${id}/refunds`, { amount: 200_000, method: "cash" })).status).toBe(201);
  });

  it("отказ банка после подтверждения снова показывает долг перед клиентом", async () => {
    const { paid, act, must, order, refund, stripe } = await start();
    const id = await paid();
    await must(act(id, "cancel", { reason: "Клиент передумал" }));
    await must(refund(id, 200_000));
    expect((await order(id)).remaining).toBe(0);
    const failed = { ...[...stripe.refunds.values()][0]!, status: "failed", failure_reason: "lost_or_stolen_card" };
    await stripe.send("refund.failed", failed);
    await stripe.send("refund.failed", failed);
    expect((await order(id)).remaining).toBe(-200_000);
  });

  it("о возврате мимо CRM узнаёт администратор, а учёт не меняется", async () => {
    const { paid, order, stripe, session, notices } = await start();
    const id = await paid();
    await stripe.send("refund.created", { object: "refund", id: "re_outside", status: "succeeded", amount: 5_000_000, currency: "uzs", payment_intent: stripe.last().payment_intent, metadata: {} });
    expect(await notices(session.admin)).toContain("online_outside");
    expect((await order(id)).remaining).toBe(0);
  });

  it("онлайн-оплату нельзя отменить записью, а менеджер не возвращает деньги", async () => {
    const { paid, order, session } = await start();
    const id = await paid();
    const { id: transactionId } = (await order(id)).transactions.find((row: { method: string }) => row.method === "online");
    expect((await call(session.admin, "POST", `/finance/transactions/${transactionId}/reverse`, { comment: "Ошибка" })).data.code).toBe("online_not_reversible");
    expect((await call(session.manager, "POST", `/orders/${id}/refunds`, { amount: 1000, method: "online" })).status).toBe(403);
  });
});

describe("Подключение", () => {
  it("без ключа онлайн-оплата выключена, а боевой ключ не принимается", async () => {
    const { confirmed, link, order, db } = await start();
    replaceProvider(null);
    const id = await confirmed();
    expect((await link(id)).data.code).toBe("online_disabled");
    expect((await order(id)).online.isEnabled).toBe(false);
    expect(await db.select().from(onlinePayments)).toHaveLength(0);
    expect(() => assertTestKey("sk_live_example")).toThrow();
    expect(() => assertTestKey("sk_test_example")).not.toThrow();
  });
});
