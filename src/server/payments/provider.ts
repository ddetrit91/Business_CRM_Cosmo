import { AppError } from "../errors";
import { createStripe } from "./stripe";

/** Суммы здесь всегда в сумах. Как их хранит платёжная система, знает только её модуль. */
export type LinkState = {
  externalId: string;
  status: "open" | "processing" | "paid" | "failed" | "expired";
  amount: number;
  paymentRef: string | null;
};
/** `externalId` нет, если система отказала сразу и возврат не создала. */
export type RefundState = { externalId: string | null; status: "pending" | "succeeded" | "failed"; problem: string | null };
export type ProviderEvent = { id: string; type: string } & (
  | { about: "link"; paymentId: string; state: LinkState }
  | { about: "attempt"; paymentId: string; problem: string }
  | { about: "refund"; refundId: string; state: RefundState }
  /** Деньги вернули или оспорили мимо CRM. */
  | { about: "outside"; paymentRef: string; amount: number }
  | { about: "other" }
);

export type NewLink = { paymentId: string; orderNumber: string; amount: number; language: "ru" | "uz-Cyrl" };
export type NewRefund = { refundId: string; paymentRef: string; amount: number };

/** Заказы и финансы не знают, какая система принимает платежи: её можно заменить, не трогая остальное. */
export type PaymentProvider = {
  createLink(input: NewLink): Promise<LinkState & { url: string; expiresAt: Date }>;
  readLink(externalId: string): Promise<LinkState>;
  /** Закрывает ссылку. Если клиент успел заплатить, возвращает уже оплаченное состояние. */
  closeLink(externalId: string): Promise<LinkState>;
  refund(input: NewRefund): Promise<RefundState>;
  /** Ищет возврат, ответ на который потерялся. */
  findRefund(input: NewRefund): Promise<RefundState | null>;
  /** Проверяет подпись и разбирает сообщение. Неверная подпись — ошибка. */
  readEvent(body: string, signature: string): Promise<ProviderEvent>;
};

let provider: PaymentProvider | null | undefined;
let usedKey: string | undefined;

/** `null` — онлайн-оплата не подключена, остальная CRM работает без неё. */
export function paymentProvider(): PaymentProvider | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (provider !== undefined && usedKey === key) return provider;
  assertTestKey(key);
  usedKey = key;
  provider = key ? createStripe(key) : null;
  return provider;
}

/** Первая версия работает только с тестовыми платежами: боевой ключ списал бы настоящие деньги. */
export function assertTestKey(key: string | undefined) {
  if (key && !key.startsWith("sk_test_")) throw new Error("STRIPE_SECRET_KEY в .env должен начинаться с sk_test_. Боевые платежи отключены");
}

export function requireProvider() {
  const current = paymentProvider();
  if (!current) throw new AppError(409, "online_disabled");
  return current;
}

/** Только для тестов: подставляет вымышленную платёжную систему. */
export function replaceProvider(next: PaymentProvider | null) {
  usedKey = process.env.STRIPE_SECRET_KEY?.trim();
  provider = next;
}

export function isOnlineEnabled() {
  try {
    return paymentProvider() !== null;
  } catch {
    return false;
  }
}
