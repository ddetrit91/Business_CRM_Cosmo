import { sign } from "node:crypto";
import { z } from "zod";

const keyFile = z.object({ client_email: z.string().min(1), private_key: z.string().includes("PRIVATE KEY") });

/**
 * Сервис-аккаунт компании: общий календарь подключается ключом, без входа человека через Google.
 * В .env лежит JSON-файл ключа в base64. Своего списка календарей у такого аккаунта нет, поэтому нужен и адрес календаря.
 */
export function readServiceAccount() {
  const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim();
  const encoded = process.env.GOOGLE_SERVICE_ACCOUNT_KEY?.trim();
  if (!calendarId || !encoded) return null;
  try {
    const { client_email: email, private_key: privateKey } = keyFile.parse(JSON.parse(Buffer.from(encoded, "base64").toString("utf8")));
    return { calendarId, email, privateKey };
  } catch {
    // Сам ключ в журнал не попадает.
    console.error("[calendar] GOOGLE_SERVICE_ACCOUNT_KEY в .env не читается: нужен JSON-файл ключа в base64");
    return null;
  }
}
export type ServiceAccount = NonNullable<ReturnType<typeof readServiceAccount>>;

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Подписанная просьба о доступе. Google меняет её на временный ключ. */
export function signAssertion({ email, privateKey }: ServiceAccount, scope: string, audience: string) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: email, scope, aud: audience, iat: now, exp: now + 600 })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}
