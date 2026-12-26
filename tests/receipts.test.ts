import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onlinePayments } from "@/server/db/schema";
import { replaceProvider } from "@/server/payments/provider";
import { settleReturned } from "@/server/payments/service";
import { findReceipt } from "@/server/receipts/service";
import { createToken, readToken } from "@/server/receipts/token";
import { call } from "./helpers";
import { createFakeStripe } from "./online-helpers";
import { createShop } from "./order-helpers";

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  replaceProvider(null);
});

describe("Чек об оплате", () => {
  it("появляется сразу после возврата клиента со Stripe, а оплата записывается один раз", async () => {
    const { session, confirmed, must, order, db } = await createShop();
    const stripe = createFakeStripe();
    const id = await confirmed();
    await must(call(session.manager, "POST", `/orders/${id}/payment-links`, { amount: 200_000 }));
    const [link] = await db.select().from(onlinePayments);
    const back = new URL(stripe.state.requests[0]!.form.get("success_url")!);
    expect(readToken("link", back.searchParams.get("payment")!)).toBe(link!.id);

    // Сам переход на страницу «Спасибо» оплатой не считается.
    expect(await settleReturned(db, link!.id)).toBeNull();
    expect((await order(id)).remaining).toBe(200_000);

    const page = stripe.pay(stripe.last());
    const entry = await settleReturned(db, link!.id);
    expect(await settleReturned(db, link!.id)).toBe(entry);
    expect(await stripe.send("checkout.session.completed", page)).toBe(200);
    const after = await order(id);
    expect(after.remaining).toBe(0);
    expect(after.transactions.filter((row: { type: string }) => row.type === "payment")).toHaveLength(1);

    const receipt = await findReceipt(db, createToken("receipt", entry!)!);
    expect(receipt).toMatchObject({ amount: 200_000, method: "online", isReversed: false, refunded: 0, client: { name: "Тест Клиент" }, order: { number: after.number, total: 200_000 } });
    expect(receipt!.items).toHaveLength(1);
    expect(JSON.stringify(receipt)).not.toContain("+998");
  });

  it("есть и у оплаты наличными, открывается только по верной подписи и помечается при отмене", async () => {
    const { session, confirmed, must, order, db } = await createShop();
    const id = await confirmed();
    await must(call(session.admin, "POST", `/orders/${id}/payments`, { amount: 50_000, method: "cash" }));
    const entry = (await order(id)).transactions.find((row: { type: string }) => row.type === "payment").id as string;
    const token = createToken("receipt", entry)!;
    expect(await findReceipt(db, token)).toMatchObject({ amount: 50_000, method: "cash", isReversed: false });
    expect(await findReceipt(db, `${entry}.wrong`)).toBeNull();
    expect(await findReceipt(db, entry)).toBeNull();
    expect(await findReceipt(db, `${token}.x`)).toBeNull();
    expect(await findReceipt(db, createToken("link", entry)!)).toBeNull();

    await must(call(session.admin, "POST", `/finance/transactions/${entry}/reverse`, { comment: "Ошибка" }));
    expect((await findReceipt(db, token))!.isReversed).toBe(true);
  });
});
