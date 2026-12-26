import Stripe from "stripe";
import { POST as postStripe } from "@/app/api/v1/webhooks/stripe/route";
import { replaceProvider } from "@/server/payments/provider";
import { createStripe } from "@/server/payments/stripe";

const SECRET = "whsec_only_for_tests";
type Row = Record<string, any>;

/** Вымышленный сервер Stripe. Модуль CRM работает с ним настоящими запросами, но в сеть они не уходят. */
export function createFakeStripe() {
  const sessions = new Map<string, Row>();
  const refunds = new Map<string, Row>();
  const answered = new Map<string, Row>();
  const state = { isDown: false, isRefundRejected: false, beforeReply: null as null | (() => Promise<void>), refundStatus: "succeeded", requests: [] as { path: string; form: URLSearchParams }[] };
  let count = 0;

  const reply = (body: Row, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fail = (code: string) => reply({ error: { type: "invalid_request_error", code, message: code } }, 400);

  async function fetchFake(url: string | URL | Request, init?: RequestInit) {
    if (state.isDown) throw new TypeError("нет связи");
    const { pathname, searchParams } = new URL(String(url));
    const form = new URLSearchParams(String(init?.body ?? ""));
    const key = new Headers(init?.headers).get("idempotency-key") ?? "";
    const path = pathname.replace("/v1", "");
    state.requests.push({ path, form });
    if (init?.method === "POST" && answered.has(key)) return reply(answered.get(key)!);
    const make = (row: Row) => (answered.set(key, row), reply(row));

    if (path === "/checkout/sessions" && init?.method === "POST") {
      const id = `cs_test_${++count}`;
      const row = {
        id,
        object: "checkout.session",
        status: "open",
        payment_status: "unpaid",
        amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
        currency: form.get("line_items[0][price_data][currency]"),
        payment_intent: null,
        url: `https://checkout.stripe.test/${id}`,
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        metadata: { paymentId: form.get("metadata[paymentId]") },
      };
      sessions.set(id, row);
      const wait = state.beforeReply;
      state.beforeReply = null;
      await wait?.();
      return make(row);
    }
    const [, sessionId, action] = path.match(/^\/checkout\/sessions\/([^/]+)(?:\/(expire))?$/) ?? [];
    if (sessionId) {
      const row = sessions.get(sessionId);
      if (!row) return fail("resource_missing");
      if (action && row.status !== "open") return fail("session_not_open");
      if (action) row.status = "expired";
      return reply(row);
    }
    if (path === "/refunds" && init?.method === "POST") {
      if (state.isRefundRejected) return fail("charge_already_refunded");
      const id = `re_test_${++count}`;
      const row = { id, object: "refund", status: state.refundStatus, amount: Number(form.get("amount")), payment_intent: form.get("payment_intent"), metadata: { refundId: form.get("metadata[refundId]") } };
      refunds.set(id, row);
      return make(row);
    }
    if (path === "/refunds") return reply({ object: "list", has_more: false, url: "/v1/refunds", data: [...refunds.values()].filter((row) => row.payment_intent === searchParams.get("payment_intent")) });
    return fail("unknown");
  }

  replaceProvider(createStripe("sk_test_fake", SECRET, fetchFake as typeof fetch));

  async function send(type: string, object: Row, { id = `evt_${++count}`, secret = SECRET } = {}) {
    const body = JSON.stringify({ id, object: "event", type, livemode: false, data: { object } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret });
    const response = await postStripe(new Request("http://crm.test/api/v1/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": signature } }));
    return response.status;
  }

  return {
    state,
    sessions,
    refunds,
    send,
    last: () => [...sessions.values()].at(-1)!,
    /** Клиент оплатил на странице Stripe. Сообщение об этом ещё не отправлено. */
    pay(session: Row) {
      Object.assign(session, { status: "complete", payment_status: "paid", payment_intent: `pi_${session.id}` });
      return session;
    },
  };
}
