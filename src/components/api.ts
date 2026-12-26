/**
 * `isTemporary` — запрос стоит повторить позже: нет связи, сбой сервера или закончился вход.
 * `status` равен 0, если ответа не было.
 */
export type ApiError = { message: string; fields: Record<string, string>; status: number; isTemporary: boolean };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };
export type Method = "GET" | "POST" | "PATCH" | "DELETE";

const TEMPORARY = [401, 408, 429];
/** На слабой связи запрос может висеть бесконечно. Фото с телефона передаются дольше. */
const TIMEOUT = 30_000;
const FILE_TIMEOUT = 90_000;
/** Ассистент готовит ответ до минуты. */
const ANSWER_TIMEOUT = 75_000;

export async function callApi<T = null>(
  path: string,
  method: Method,
  body: unknown,
  networkError: string,
  repeatKey?: string,
  /** Чья это запись. Если вошёл другой сотрудник, сервер её не примет. */
  employeeId?: string,
): Promise<ApiResult<T>> {
  const isFile = body instanceof Blob;
  try {
    const response = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        "Content-Type": isFile ? "application/octet-stream" : "application/json",
        ...(repeatKey && { "Idempotency-Key": repeatKey }),
        ...(employeeId && { "X-Employee-Id": employeeId }),
      },
      body: isFile ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(isFile ? FILE_TIMEOUT : path.startsWith("/assistant/") ? ANSWER_TIMEOUT : TIMEOUT),
    });
    const { status } = response;
    if (response.ok) return { ok: true, data: (status === 204 ? null : await response.json()) as T };
    // Прокси может ответить обычной страницей вместо JSON.
    const data = await response.json().catch(() => ({}));
    return { ok: false, error: { message: data.message ?? networkError, fields: data.fields ?? {}, status, isTemporary: status >= 500 || TEMPORARY.includes(status) } };
  } catch {
    return { ok: false, error: { message: networkError, fields: {}, status: 0, isTemporary: true } };
  }
}
