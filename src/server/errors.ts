import type { Messages } from "@/i18n/config";

/** Названия приходят на двух языках: нужный выбирается, когда известен язык ответа. */
type ErrorValue = number | { nameRu: string; nameUz: string };
export type ErrorValues = Record<string, ErrorValue>;

export type ErrorCode = keyof Messages["errors"];

/** Ожидаемая ошибка. Текст для человека берётся из переводов по коду. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    readonly details: { fields?: Record<string, ErrorCode>; values?: ErrorValues; retryAfter?: number } = {},
  ) {
    super(code);
  }
}

/** Нарушение уникальности в PostgreSQL. Drizzle прячет исходную ошибку в cause. */
export function isUniqueViolation(error: unknown) {
  const cause = error instanceof Error && error.cause ? error.cause : error;
  return typeof cause === "object" && cause !== null && "code" in cause && cause.code === "23505";
}

/** Drizzle добавляет в текст ошибки параметры запроса, а среди них бывают хеши и телефоны. */
export function logError(scope: string, error: unknown) {
  const source = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const code = typeof source === "object" && source !== null && "code" in source ? ` [${String(source.code)}]` : "";
  console.error(`[${scope}]${code}`, source instanceof Error ? source.stack : "Неизвестная ошибка");
}

export const notFound = () => new AppError(404, "not_found");
export const forbidden = () => new AppError(403, "forbidden");
/** `values` подставляются в текст ошибки, например «Доступно: {available}». */
export const fieldError = (field: string, code: ErrorCode, status = 400, values?: ErrorValues) =>
  new AppError(status, "invalid_data", { fields: { [field]: code }, values });
