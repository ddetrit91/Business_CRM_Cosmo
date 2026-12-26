import Stripe from "stripe";
import { appUrl } from "../app-url";
import { AppError, fieldError } from "../errors";
import { createToken } from "../receipts/token";
import type { LinkState, PaymentProvider, ProviderEvent, RefundState } from "./provider";

const CURRENCY = "uzs";
/** Stripe принимает сумму в сотых долях: 100 000 сум — это 10000000. Пересчёт живёт только здесь. */
const toMinor = (amount: number) => amount * 100;

function fromMinor(value: number | null, currency: string | null) {
  if (currency !== CURRENCY || value === null || value % 100 !== 0) throw new Error(`Неожиданная сумма от Stripe: ${value} ${currency}`);
  return value / 100;
}

/** Без уточнений Stripe возвращает номер связанной записи, а не её саму. */
const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

function toLinkState(session: Stripe.Checkout.Session): LinkState {
  const status = session.status === "complete" ? (session.payment_status === "paid" ? "paid" : "processing") : session.status === "expired" ? "expired" : "open";
  return { externalId: session.id, status, amount: fromMinor(session.amount_total, session.currency), paymentRef: idOf(session.payment_intent) };
}

function toRefundState(refund: Stripe.Refund): RefundState {
  const status = refund.status === "succeeded" ? "succeeded" : refund.status === "failed" || refund.status === "canceled" ? "failed" : "pending";
  return { externalId: refund.id, status, problem: refund.failure_reason ?? null };
}

/** Переводит ошибку Stripe в понятную. Подробности остаются в журнале сервера. */
async function ask<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "amount_too_small") throw fieldError("amount", "online_too_small");
    if (error instanceof Stripe.errors.StripeError) {
      console.error(`[stripe] ${error.type} ${error.code ?? ""} ${error.requestId ?? ""}`);
      throw new AppError(502, "online_unavailable");
    }
    throw error;
  }
}

export function createStripe(key: string, webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim(), request?: typeof fetch): PaymentProvider {
  const stripe = new Stripe(key, { timeout: 10_000, maxNetworkRetries: 1, ...(request && { httpClient: Stripe.createFetchHttpClient(request) }) });
  const readLink = async (externalId: string) => toLinkState(await ask(() => stripe.checkout.sessions.retrieve(externalId)));

  return {
    readLink,

    async createLink({ paymentId, orderNumber, amount, language }) {
      // Ни имени, ни телефона, ни состава заказа Stripe не получает.
      const metadata = { paymentId, order: orderNumber };
      const token = createToken("link", paymentId);
      const back = (page: string) => appUrl(`/pay/${page}?lang=${language}`);
      const session = await ask(() =>
        stripe.checkout.sessions.create(
          {
            mode: "payment",
            allowed_payment_method_types: ["card"],
            adaptive_pricing: { enabled: false },
            line_items: [{ quantity: 1, price_data: { currency: CURRENCY, unit_amount: toMinor(amount), product_data: { name: orderNumber } } }],
            client_reference_id: paymentId,
            metadata,
            payment_intent_data: { metadata },
            locale: language === "ru" ? "ru" : "auto",
            success_url: token ? `${back("success")}&payment=${token}` : back("success"),
            cancel_url: back("cancel"),
          },
          // Повтор после обрыва вернёт ту же страницу оплаты, а не создаст вторую.
          { idempotencyKey: `link-${paymentId}` },
        ),
      );
      if (!session.url) throw new AppError(502, "online_unavailable");
      return { ...toLinkState(session), url: session.url, expiresAt: new Date(session.expires_at * 1000) };
    },

    async closeLink(externalId) {
      try {
        return toLinkState(await stripe.checkout.sessions.expire(externalId));
      } catch (error) {
        // Закрыть можно только открытую страницу. Значит, она уже закрыта или оплачена.
        if (error instanceof Stripe.errors.StripeInvalidRequestError) return readLink(externalId);
        return ask(() => Promise.reject(error));
      }
    },

    async refund({ refundId, paymentRef, amount }) {
      try {
        return toRefundState(await stripe.refunds.create({ payment_intent: paymentRef, amount: toMinor(amount), metadata: { refundId } }, { idempotencyKey: `refund-${refundId}` }));
      } catch (error) {
        // Отказ по существу повтор не исправит. При обрыве и сбое судьба возврата неизвестна, он остаётся ожидающим.
        if (error instanceof Stripe.errors.StripeInvalidRequestError) return { externalId: null, status: "failed", problem: error.code ?? "rejected" };
        return ask(() => Promise.reject(error));
      }
    },

    async findRefund({ refundId, paymentRef }) {
      const list = await ask(() => stripe.refunds.list({ payment_intent: paymentRef, limit: 100 }));
      const found = list.data.find((refund) => refund.metadata?.refundId === refundId);
      return found ? toRefundState(found) : null;
    },

    async readEvent(body, signature) {
      if (!webhookSecret) throw new AppError(409, "online_disabled");
      let event: Stripe.Event;
      try {
        event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
      } catch {
        throw new AppError(400, "bad_signature");
      }
      return toEvent(event);
    },
  };
}

function toEvent(event: Stripe.Event): ProviderEvent {
  const { id, type } = event;
  const other = { id, type, about: "other" as const };
  if (event.livemode) return other;
  const outside = (source: { payment_intent: string | { id: string } | null; amount: number; currency: string }): ProviderEvent => {
    const paymentRef = idOf(source.payment_intent);
    return paymentRef && source.currency === CURRENCY ? { id, type, about: "outside", paymentRef, amount: Math.ceil(source.amount / 100) } : other;
  };
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const session = event.data.object;
      const paymentId = session.metadata?.paymentId;
      if (!paymentId) return other;
      const state = toLinkState(session);
      return { id, type, about: "link", paymentId, state: event.type === "checkout.session.async_payment_failed" ? { ...state, status: "failed" } : state };
    }
    case "payment_intent.payment_failed": {
      const intent = event.data.object;
      const paymentId = intent.metadata?.paymentId;
      const reason = intent.last_payment_error;
      return paymentId ? { id, type, about: "attempt", paymentId, problem: reason?.decline_code ?? reason?.code ?? "unknown" } : other;
    }
    case "refund.created":
    case "refund.updated":
    case "refund.failed": {
      const refund = event.data.object;
      const refundId = refund.metadata?.refundId;
      if (refundId) return { id, type, about: "refund", refundId, state: toRefundState(refund) };
      return event.type === "refund.created" ? outside(refund) : other;
    }
    case "charge.dispute.created":
      return outside(event.data.object);
    default:
      return other;
  }
}
