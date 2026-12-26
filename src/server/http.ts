import { createTranslator } from "next-intl";
import { z } from "zod";
import { formatNumber, localName } from "@/components/format";
import { LOCALE_COOKIE, MESSAGES, toLocale } from "@/i18n/config";
import type { Actor } from "./auth/actor";
import { findActor } from "./auth/service";
import { getDb, type Db } from "./db/client";
import { AppError, logError, type ErrorCode } from "./errors";

const EMPLOYEE_HEADER = "x-employee-id";
export const SESSION_COOKIE = "crm_session";

type Context = {
  req: Request;
  db: Db;
  ip: string | null;
  token: string | undefined;
  actor: Actor | null;
  params: Record<string, string>;
};
type SignedInContext = Context & { actor: Actor; token: string };
type RouteArgs = { params: Promise<Record<string, string>> };

type Options = { allowPasswordChangePending?: boolean };

/** Обработчик, доступный без входа. */
export const publicRoute = (handler: (ctx: Context) => Promise<Response>) => (req: Request, args?: RouteArgs) =>
  run(req, args, handler);

/** Обработчик, для которого нужен вход. Права на действие проверяет бизнес-логика. */
export const privateRoute =
  (handler: (ctx: SignedInContext) => Promise<Response>, options: Options = {}) =>
  (req: Request, args?: RouteArgs) =>
    run(req, args, async (ctx) => {
      const { actor, token } = ctx;
      if (!actor || !token) throw new AppError(401, "unauthorized");
      // Очередь курьера называет, чья это запись: во второй вкладке мог войти другой сотрудник.
      const expected = ctx.req.headers.get(EMPLOYEE_HEADER);
      if (expected && expected !== actor.id) throw new AppError(401, "unauthorized");
      if (actor.mustChangePassword && !options.allowPasswordChangePending) {
        throw new AppError(403, "password_change_required");
      }
      return handler({ ...ctx, actor, token });
    });

async function run(req: Request, args: RouteArgs | undefined, handler: (ctx: Context) => Promise<Response>) {
  try {
    if (req.method !== "GET") assertSameOrigin(req);
    const db = await getDb();
    const ip = clientIp(req);
    const token = readCookie(req, SESSION_COOKIE);
    const actor = await findActor(db, token);
    const params = (await args?.params) ?? {};
    return await handler({ req, db, ip, token, params, actor: actor && { ...actor, ip } });
  } catch (error) {
    return errorResponse(req, error);
  }
}

/** Заголовок может подделать кто угодно, поэтому верим ему только за своим прокси: он дописывает адрес последним. */
function clientIp(req: Request) {
  if (process.env.TRUST_PROXY !== "1") return null;
  return req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
}

/** Защита от CSRF: чужой сайт не может отправить запрос от имени сотрудника. */
function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host") ?? new URL(req.url).host;
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) throw new AppError(403, "bad_origin");
}

export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const body: unknown = await req.json().catch(() => null);
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const fields: Record<string, ErrorCode> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join(".");
    if (field) fields[field] ??= isErrorCode(issue.message) ? issue.message : "invalid_value";
  }
  throw new AppError(400, "invalid_data", { fields });
}

/** Параметры списка из адреса. Недопустимые значения заменяются обычными, как задано в схеме. */
export const readQuery = <T extends z.ZodType>(req: Request, schema: T): z.infer<T> =>
  schema.parse(Object.fromEntries(new URL(req.url).searchParams));

/** Обязателен для действий с товаром и деньгами: защищает от двойного выполнения. */
export function repeatKey(req: Request) {
  const key = req.headers.get("idempotency-key")?.trim();
  if (!key || key.length > 100) throw new AppError(400, "repeat_key_required");
  return key;
}

const isErrorCode = (value: string): value is ErrorCode => value in MESSAGES.ru.errors;

export function errorResponse(req: Request, error: unknown) {
  if (!(error instanceof AppError)) logError("api", error);
  const { status, code, details } = error instanceof AppError ? error : new AppError(500, "internal");
  const locale = toLocale(readCookie(req, LOCALE_COOKIE));
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: "errors" });
  const values = Object.fromEntries(
    Object.entries({ seconds: details.retryAfter ?? 0, ...details.values }).map(([name, value]) => [
      name,
      typeof value === "number" ? formatNumber(value) : localName(locale, value),
    ]),
  );
  const fields =
    details.fields && Object.fromEntries(Object.entries(details.fields).map(([field, key]) => [field, t(key, values)]));

  return Response.json(
    { code, message: t(code, values), fields },
    { status, headers: details.retryAfter ? { "Retry-After": String(details.retryAfter) } : undefined },
  );
}

export function readCookie(req: Request, name: string) {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

export function cookie(name: string, value: string, options: { maxAge: number; httpOnly?: boolean }) {
  return [
    `${name}=${value}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${options.maxAge}`,
    options.httpOnly && "HttpOnly",
    process.env.NODE_ENV === "production" && "Secure",
  ]
    .filter(Boolean)
    .join("; ");
}

export function withCookies(response: Response, ...cookies: string[]) {
  for (const value of cookies) response.headers.append("Set-Cookie", value);
  return response;
}
