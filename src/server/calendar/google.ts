import { z } from "zod";
import { appUrl } from "../app-url";
import { AppError } from "../errors";
import { readServiceAccount, signAssertion, type ServiceAccount } from "./service-account";

/**
 * Вход через Google и его официальный MCP-сервер календаря. Адреса взяты из документации Google:
 * developers.google.com/workspace/calendar/api/guides/configure-mcp-server. Перед записью в общий календарь
 * сервер задаёт вопрос, и ответить на него должен человек: developers.google.com/workspace/guides/mcp-elicitation.
 */
const MCP_URL = "https://calendarmcp.googleapis.com/mcp/v1";
const PROTOCOL = "2026-07-28";
const CLIENT = {
  "io.modelcontextprotocol/protocolVersion": PROTOCOL,
  "io.modelcontextprotocol/clientInfo": { name: "CRM", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
/** Только события: ни почты, ни настроек календаря, ни списка календарей. */
const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const TIMEOUT = 15_000;

/** Другие функции сервера, в том числе удаление, CRM вызвать не может. */
type ToolName = "list_events" | "create_event" | "update_event";

let request: typeof fetch = (...args) => fetch(...args);
/** Только для тестов: вместо Google отвечает вымышленный сервер. */
export const replaceGoogleFetch = (next: typeof fetch | undefined) => {
  request = next ?? ((...args) => fetch(...args));
};

/** Google отозвал доступ: помогает только новое подключение. */
export class AccessRevoked extends Error {}
/** Google получил запрос и отклонил его. При обрыве связи этого не узнать: действие могло выполниться. */
export class CallRejected extends AppError {
  constructor() {
    super(502, "calendar_unavailable");
  }
}

/** Вопрос Google перед записью. `state` связывает ответ именно с этим событием. */
export type Question = { message: string; title: string; options: { value: string; label: string }[]; state: string };
/** Что выбрал человек в ответ на вопрос. */
export type Approval = { state: string; choice: string };
export class ApprovalNeeded extends Error {
  constructor(readonly question: Question) {
    super("approval_needed");
  }
}

const callbackUrl = () => appUrl("/api/v1/calendar/callback");
const credentials = () => ({ client_id: process.env.GOOGLE_CLIENT_ID?.trim() ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "" });

export const signInUrl = (state: string) =>
  `${AUTH_URL}?${new URLSearchParams({ client_id: credentials().client_id, redirect_uri: callbackUrl(), response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", state })}`;

async function send(url: string, init: RequestInit) {
  try {
    return await request(url, { ...init, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" });
  } catch {
    throw new AppError(502, "calendar_unavailable");
  }
}

const tokens = z.object({ access_token: z.string().min(1), expires_in: z.number(), refresh_token: z.string().optional(), scope: z.string().optional() });

async function getTokens(params: Record<string, string>) {
  const response = await send(TOKEN_URL, { method: "POST", body: new URLSearchParams(params) });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = z.object({ error: z.string() }).safeParse(body).data?.error ?? "";
    console.error(`[calendar] token ${response.status} ${code.slice(0, 40)}`);
    if (code === "invalid_grant") throw new AccessRevoked();
    throw new AppError(502, "calendar_unavailable");
  }
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: seconds, scope } = tokens.parse(body);
  return { accessToken, refreshToken, scope, expiresAt: new Date(Date.now() + seconds * 1000) };
}

export const exchangeCode = (code: string) => getTokens({ ...credentials(), grant_type: "authorization_code", code, redirect_uri: callbackUrl() });
export const refreshAccess = (refreshToken: string) => getTokens({ ...credentials(), grant_type: "refresh_token", refresh_token: refreshToken });
export const serviceAccess = (account: ServiceAccount) => getTokens({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signAssertion(account, SCOPE, TOKEN_URL) });
/** Пользователь на экране Google может снять галочку с календаря. */
export const allowsEvents = (scope: string | undefined) => !scope || scope.split(" ").includes(SCOPE);

export async function revokeAccess(refreshToken: string) {
  const response = await send(REVOKE_URL, { method: "POST", body: new URLSearchParams({ token: refreshToken }) });
  return response.ok;
}

const event = z.object({ id: z.string().min(1), summary: z.string().optional(), description: z.string().optional() });
export type CalendarEvent = z.infer<typeof event>;
const questionResult = z
  .object({
    requestState: z.string().min(1),
    inputRequests: z.object({
      approval_choice: z.object({
        params: z.object({
          message: z.string(),
          requestedSchema: z.object({ properties: z.object({ approval_choice: z.object({ title: z.string().default(""), enum: z.array(z.string()).min(1), enumNames: z.array(z.string()).default([]) }) }) }),
        }),
      }),
    }),
  })
  .transform(({ requestState, inputRequests }): Question => {
    const { message, requestedSchema } = inputRequests.approval_choice.params;
    const { title, enum: values, enumNames } = requestedSchema.properties.approval_choice;
    return { message, title, state: requestState, options: values.map((value, index) => ({ value, label: enumNames[index] ?? value })) };
  });
const rpcAnswer = z.object({
  result: z.looseObject({ resultType: z.string().optional(), isError: z.boolean().optional(), structuredContent: z.unknown().optional(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() }).optional(),
  error: z.object({ code: z.number() }).optional(),
});

/** Язык вопроса и ответ на него, если человек уже ответил. */
export type Dialog = { locale?: string; approval?: Approval };

/** Один вызов функции MCP-сервера. Ответ — это данные: из него берутся только нужные поля. */
async function callTool(accessToken: string, name: ToolName, args: Record<string, unknown>, { locale, approval }: Dialog = {}): Promise<unknown> {
  const calendarId = readServiceAccount()?.calendarId;
  const response = await send(MCP_URL, {
    method: "POST",
    // Метод и имя функции Google сверяет с телом запроса и без них отвечает ошибкой -32020.
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL,
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
      ...(locale && { "Accept-Language": locale }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: { ...args, ...(calendarId && { calendarId }) },
        ...(approval && { requestState: approval.state, inputResponses: { approval_choice: { action: "accept", content: { approval_choice: approval.choice } } } }),
        _meta: CLIENT,
      },
    }),
  });
  if (response.status === 401) throw new AccessRevoked();
  const text = await response.text().catch(() => {
    throw new AppError(502, "calendar_unavailable");
  });
  const answer = rpcAnswer.safeParse(readJson(response.headers.get("content-type")?.includes("event-stream") ? lastEvent(text) : text)).data;
  const question = answer?.result?.resultType === "input_required" ? questionResult.safeParse(answer.result).data : undefined;
  if (question) throw new ApprovalNeeded(question);
  if (!response.ok || !answer?.result || answer.result.resultType === "input_required" || answer.error || answer.result.isError) {
    console.error(`[calendar] ${name} ${response.status} ${answer?.error?.code ?? ""}`);
    throw answer?.error || answer?.result?.isError ? new CallRejected() : new AppError(502, "calendar_unavailable");
  }
  return answer.result.structuredContent ?? readJson(answer.result.content?.find((item) => item.type === "text")?.text ?? "");
}

/** Сервер может ответить потоком: сам ответ — в последнем сообщении с данными. */
const lastEvent = (text: string) =>
  text
    .split(/\r?\n\r?\n/)
    .map((part) => part.split(/\r?\n/).flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trim()] : [])).join("\n"))
    .filter(Boolean)
    .at(-1) ?? "";

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export type EventTime = { day: string; from: string; to: string };
const time = ({ day, from, to }: EventTime) => ({ startTime: `${day}T${from}:00`, endTime: `${day}T${to}:00`, timeZone: "Asia/Tashkent" });

function toEvent(data: unknown): CalendarEvent {
  const parsed = event.safeParse(data);
  if (parsed.success) return parsed.data;
  console.error("[calendar] ответ без номера события");
  throw new AppError(502, "calendar_unavailable");
}

export const createEvent = async (accessToken: string, when: EventTime, summary: string, description: string, dialog?: Dialog) =>
  toEvent(await callTool(accessToken, "create_event", { ...time(when), summary, description, notificationLevel: "NONE", availability: "AVAILABILITY_FREE" }, dialog));

export const moveEvent = async (accessToken: string, eventId: string, when: EventTime, dialog?: Dialog) =>
  toEvent(await callTool(accessToken, "update_event", { eventId, ...time(when), notificationLevel: "NONE" }, dialog));

/** События за дни `from`–`to`. По ним видно, не создалось ли событие, ответ о котором потерялся. */
export async function listEvents(accessToken: string, from: string, to: string, text?: string) {
  const data = await callTool(accessToken, "list_events", { startTime: `${from}T00:00:00`, endTime: `${to}T23:59:59`, timeZone: "Asia/Tashkent", pageSize: 250, ...(text && { fullText: text }) });
  const list = z.object({ summary: z.string().optional(), events: z.array(z.unknown()).default([]) }).safeParse(data).data;
  return { title: list?.summary ?? null, events: (list?.events ?? []).flatMap((item) => event.safeParse(item).data ?? []) };
}
