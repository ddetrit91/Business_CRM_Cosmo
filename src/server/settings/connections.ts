import { assertAdmin, type Actor } from "../auth/actor";
import { calendarState } from "../calendar/service";
import type { Db } from "../db/client";
import { isOnlineEnabled } from "../payments/provider";

/** `waiting` — ключи есть, осталось войти в Google. `revoked` — доступ отозван, войти нужно заново. */
export type Connection = { name: "stripe" | "gemini" | "google"; state: "ready" | "off" | "waiting" | "revoked"; missing: string[]; title?: string | null; isService?: boolean };

const missingOf = (...names: string[]) => names.filter((name) => !process.env[name]?.trim());

/** Какие внешние сервисы подключены. Значения ключей отсюда не выходят, только имена пустых строк. */
export async function readConnections(db: Db, actor: Actor): Promise<Connection[]> {
  assertAdmin(actor);
  const stripe = missingOf("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET");
  const gemini = missingOf("GEMINI_API_KEY");
  const calendar = await calendarState(db);
  // Обычный путь — сервис-аккаунт. Строки для входа через Google показываем, только если их начали заполнять.
  const usesSignIn = !process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim() && missingOf("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET").length < 2;
  const google = calendar.isService ? [] : usesSignIn ? missingOf("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ENCRYPTION_KEY") : missingOf("GOOGLE_SERVICE_ACCOUNT_KEY", "GOOGLE_CALENDAR_ID");
  return [
    { name: "stripe", state: isOnlineEnabled() && stripe.length === 0 ? "ready" : "off", missing: stripe },
    { name: "gemini", state: gemini.length === 0 ? "ready" : "off", missing: gemini },
    { name: "google", state: !calendar.isConfigured ? "off" : calendar.isConnected ? "ready" : calendar.isRevoked ? "revoked" : "waiting", missing: google, title: calendar.isConnected ? calendar.title : null, isService: calendar.isService },
  ];
}
