import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as callback } from "@/app/api/v1/calendar/callback/route";
import { POST as connect } from "@/app/api/v1/calendar/connect/route";
import { replaceGoogleFetch } from "@/server/calendar/google";
import { calendarDraft } from "@/server/calendar/service";
import { addDays, today } from "@/server/dates";
import { calendarConnections, calendarLinks } from "@/server/db/schema";
import { call } from "./helpers";
import { createShop } from "./order-helpers";

type Row = Record<string, any>;
const ORIGIN = "http://localhost:3000";
const tomorrow = addDays(today(), 1);
const later = addDays(today(), 3);

/** Вымышленный Google: вход, обновление доступа и MCP-сервер календаря. */
function createGoogle() {
  const events = new Map<string, Row>();
  const calls: { name: string; args: Row; token: string }[] = [];
  const assertions: string[] = [];
  const state = { isDown: false, isRevoked: false, losesReply: false, rejectsMissing: false, rejectsUpdates: false, rejectedToken: "", isStream: false, asks: false, expiresIn: 3600, scope: "https://www.googleapis.com/auth/calendar.events", tokens: 0 };
  const reply = (body: Row, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  replaceGoogleFetch((async (url: string, init: RequestInit) => {
    if (state.isDown) throw new TypeError("нет связи");
    const { hostname, pathname } = new URL(url);
    if (hostname === "oauth2.googleapis.com") {
      if (pathname === "/revoke") return reply({});
      if (state.isRevoked) return reply({ error: "invalid_grant" }, 400);
      const assertion = new URLSearchParams(String(init.body)).get("assertion");
      if (assertion) assertions.push(assertion);
      const isFirst = new URLSearchParams(String(init.body)).get("grant_type") === "authorization_code";
      return reply({ access_token: `access-${++state.tokens}`, expires_in: state.expiresIn, scope: state.scope, ...(isFirst && { refresh_token: "refresh-secret" }) });
    }
    const { params } = JSON.parse(String(init.body)) as { params: { name: string; arguments: Row; requestState?: string; inputResponses?: Row } };
    const { name, arguments: args } = params;
    const sent = new Headers(init.headers);
    if (sent.get("mcp-method") !== "tools/call" || sent.get("mcp-name") !== name || !sent.get("mcp-protocol-version")) return reply({ jsonrpc: "2.0", id: 1, error: { code: -32020 } }, 400);
    calls.push({ name, args, token: new Headers(init.headers).get("authorization") ?? "" });
    let result: Row;
    if (state.rejectedToken && calls.at(-1)!.token === state.rejectedToken) return reply({}, 401);
    // Настоящий Google связывает ответ человека с точными данными события.
    if (state.asks && name !== "list_events" && params.requestState !== JSON.stringify(args))
      return reply({ jsonrpc: "2.0", id: 1, result: { resultType: "input_required", requestState: JSON.stringify(args), inputRequests: { approval_choice: { method: "elicitation/create", params: { mode: "form", message: `**${args.summary ?? "Перенос"}**`, requestedSchema: { properties: { approval_choice: { title: "Разрешить CRM?", enum: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"], enumNames: ["Разрешить один раз", "Разрешать всегда", "Не разрешать"] } } } } } } } });
    if (args.eventId && (state.rejectsUpdates || (state.rejectsMissing && !events.has(args.eventId)))) return reply({ jsonrpc: "2.0", id: 1, result: { isError: true, content: [] } });
    if (name === "list_events") result = { summary: "Календарь компании", events: [...events.values()].filter((event) => event.startTime >= args.startTime && event.startTime <= args.endTime && (!args.fullText || event.description.includes(args.fullText))) };
    else {
      const id = args.eventId ?? `event-${events.size + 1}`;
      events.set(id, { ...events.get(id), ...args, id });
      result = events.get(id)!;
    }
    if (state.losesReply) throw new TypeError("ответ потерян");
    const answer = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(result) }] } };
    return state.isStream ? new Response(`event: message\ndata: ${JSON.stringify(answer)}\n\n`, { headers: { "content-type": "text/event-stream" } }) : reply(answer);
  }) as typeof fetch);
  return { events, calls, assertions, state };
}

/** Проходит вход так, как это делает браузер: с cookie, полученной при его начале. */
async function signInGoogle(session: string, change: { state?: string; cookie?: string } = {}) {
  const start = await connect(new Request(`${ORIGIN}/api/v1/calendar/connect`, { method: "POST", headers: { host: "localhost:3000", origin: ORIGIN, cookie: `crm_session=${session}` }, body: "{}" }), { params: Promise.resolve({}) });
  if (start.status !== 200) return { status: start.status, location: null, url: null };
  const { url } = (await start.json()) as { url: string };
  const cookie = change.cookie ?? start.headers.getSetCookie().join(";").match(/crm_calendar_state=([^;]+)/)![1];
  const state = change.state ?? new URL(url).searchParams.get("state")!;
  const back = await callback(new Request(`${ORIGIN}/api/v1/calendar/callback?${new URLSearchParams({ code: "code", state })}`, { headers: { host: "localhost:3000", cookie: `crm_session=${session}; crm_calendar_state=${cookie}` } }), { params: Promise.resolve({}) });
  return { status: back.status, location: back.headers.get("location"), url: new URL(url) };
}

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "client-for-tests");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "only-for-tests");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("APP_URL", ORIGIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  replaceGoogleFetch(undefined);
});

async function connected() {
  const google = createGoogle();
  const shop = await createShop();
  expect((await signInGoogle(shop.session.admin)).location).toBe(`${ORIGIN}/settings?calendar=connected`);
  google.calls.length = 0;
  const id = await shop.confirmed();
  await shop.must(shop.pay(id, 200_000));
  await shop.must(call(shop.session.manager, "POST", "/deliveries", { orderId: id, courierId: shop.courier.id, plannedOn: tomorrow, plannedFrom: "11:00", plannedTo: "13:00", note: "" }));
  const { deliveries, number } = await shop.order(id);
  const delivery = { kind: "delivery" as const, id: deliveries[0].id as string };
  const save = (body: object = {}, session = shop.session.manager) => call(session, "POST", "/calendar/events", { ...delivery, day: tomorrow, from: "11:00", to: "13:00", ...body });
  return { ...shop, google, orderId: id, number: number as string, delivery, save };
}

describe("Подключение календаря", () => {
  it("подключает только администратор, ключи доступа в базе зашифрованы", async () => {
    const google = createGoogle();
    const { db, session } = await createShop();
    for (const who of [session.manager, session.courier]) expect((await signInGoogle(who)).status).toBe(403);
    const { url } = await signInGoogle(session.admin);
    expect(url!.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/calendar.events");
    expect(url!.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/v1/calendar/callback`);
    const [row] = await db.select().from(calendarConnections);
    expect(row).toMatchObject({ title: "Календарь компании", isRevoked: false });
    expect(JSON.stringify(row)).not.toMatch(/refresh-secret|access-1/);
    expect(google.calls.map((item) => item.name)).toEqual(["list_events"]);
  });

  it("чужой или потерянный state и отказ в доступе ничего не подключают", async () => {
    const google = createGoogle();
    const { db, session } = await createShop();
    const failed = `${ORIGIN}/settings?calendar=failed`;
    expect((await signInGoogle(session.admin, { state: "x".repeat(32) })).location).toBe(failed);
    expect((await signInGoogle(session.admin, { cookie: "" })).location).toBe(failed);
    google.state.scope = "openid";
    expect((await signInGoogle(session.admin)).location).toBe(failed);
    expect(await db.select().from(calendarConnections)).toHaveLength(0);
  });

  it("отключение удаляет ключи, даже если Google не ответил", async () => {
    const { db, session, google, save } = await connected();
    expect((await call(session.manager, "POST", "/calendar/disconnect", {})).status).toBe(403);
    google.state.isDown = true;
    expect((await call(session.admin, "POST", "/calendar/disconnect", {})).data).toEqual({ isRevokedAtGoogle: false });
    expect(await db.select().from(calendarConnections)).toHaveLength(0);
    expect((await save()).data.code).toBe("calendar_disabled");
  });
});

describe("События", () => {
  it("в событии только номер заказа и ссылка", async () => {
    const { google, save, must, number, orderId } = await connected();
    google.state.isStream = true;
    expect(await must(save())).toEqual({ isMoved: false });
    const [{ name, args }] = google.calls.slice(0, 1) as unknown as [{ name: string; args: Row }];
    expect(name).toBe("create_event");
    expect(args).toMatchObject({ summary: `Доставка заказа ${number}`, startTime: `${tomorrow}T11:00:00`, endTime: `${tomorrow}T13:00:00`, timeZone: "Asia/Tashkent", notificationLevel: "NONE", availability: "AVAILABILITY_FREE" });
    expect(args.description).toContain(`${ORIGIN}/orders/${orderId}`);
    expect(JSON.stringify(args)).not.toMatch(/998|Тест Клиент|Примерная|200/);
  });

  it("повторное нажатие переносит событие, а не создаёт второе", async () => {
    const { google, save, must, db, delivery } = await connected();
    await must(save());
    const planned = { day: later, from: "09:00", to: "10:00" };
    expect(await calendarDraft(db, delivery, planned)).toMatchObject({ isStale: true, suggested: planned });
    expect(await must(save(planned))).toEqual({ isMoved: true });
    expect(google.events.size).toBe(1);
    expect(await calendarDraft(db, delivery, planned)).toMatchObject({ isStale: false, saved: { ...planned, isSaved: true } });
  });

  it("если в доставке нет времени, выбранное человеком не считается переносом", async () => {
    const { save, must, db, delivery } = await connected();
    await must(save({ from: "15:00", to: "16:00" }));
    const planned = { day: tomorrow, from: null, to: null };
    expect(await calendarDraft(db, delivery, planned)).toMatchObject({ isStale: false, saved: { from: "15:00", to: "16:00", isSaved: true } });
    expect(await calendarDraft(db, delivery, { ...planned, day: later })).toMatchObject({ isStale: true });
    expect(await calendarDraft(db, delivery, { ...planned, from: "12:00", to: "13:00" })).toMatchObject({ isStale: true });
  });

  it("если ответ потерялся, повтор находит уже созданное событие", async () => {
    const { google, save, must, db, delivery } = await connected();
    google.state.losesReply = true;
    const lost = await save();
    expect([lost.status, lost.data.code]).toEqual([502, "calendar_unavailable"]);
    expect((await calendarDraft(db, delivery, { day: tomorrow }))!.saved).toMatchObject({ isSaved: false });
    google.state.losesReply = false;
    // Перед повтором человек выбрал другой день: искать нужно по прежнему.
    await must(save({ day: later }));
    expect(google.events.size).toBe(1);
    expect([...google.events.values()][0]).toMatchObject({ startTime: `${later}T11:00:00` });
    expect(await db.select().from(calendarLinks)).toHaveLength(1);
  });

  it("пока прежний день не проверен, он не забывается", async () => {
    const { google, save, must } = await connected();
    google.state.losesReply = true;
    await save();
    google.state.losesReply = false;
    google.state.isDown = true;
    expect((await save({ day: later })).status).toBe(502);
    google.state.isDown = false;
    await must(save({ day: later }));
    expect(google.events.size).toBe(1);
  });

  it("удалённое в календаре событие создаётся заново", async () => {
    const { google, save, must } = await connected();
    await must(save());
    google.events.clear();
    google.state.rejectsMissing = true;
    await must(save({ day: later }));
    expect([...google.events.values()]).toMatchObject([{ startTime: `${later}T11:00:00` }]);
  });

  it("если потерялся ответ о переносе, второе событие не появляется", async () => {
    const { google, save, must } = await connected();
    await must(save());
    google.state.losesReply = true;
    expect((await save({ day: later })).status).toBe(502);
    google.state.losesReply = false;
    // Временный отказ, пока событие стоит не в том дне, который помнит CRM.
    google.state.rejectsUpdates = true;
    expect((await save({ day: addDays(later, 1) })).status).toBe(502);
    google.state.rejectsUpdates = false;
    await must(save({ day: addDays(later, 1) }));
    expect([...google.events.values()]).toMatchObject([{ startTime: `${addDays(later, 1)}T11:00:00` }]);
  });

  it("отклонённый доступ обновляется, а новое подключение старый запрос не портит", async () => {
    const { google, save, must, db } = await connected();
    google.state.rejectedToken = "Bearer access-1";
    await must(save());
    expect(await db.select().from(calendarConnections)).toMatchObject([{ isRevoked: false }]);
    expect(google.events.size).toBe(1);
  });

  it("два нажатия сразу создают одно событие", async () => {
    const { google, save } = await connected();
    const statuses = (await Promise.all([save(), save()])).map((item) => item.status);
    expect(statuses).toContain(200);
    expect(google.events.size).toBe(1);
  });

  it("сбой календаря не мешает доставке, а отозванный доступ виден", async () => {
    const { google, save, must, db, act, orderId, order } = await connected();
    await db.update(calendarConnections).set({ expiresAt: new Date(0) });
    google.state.isRevoked = true;
    expect((await save()).data.code).toBe("calendar_revoked");
    expect(await db.select().from(calendarConnections)).toMatchObject([{ isRevoked: true }]);
    await must(act(orderId, "pack"));
    await must(act(orderId, "ship"));
    expect((await order(orderId)).status).toBe("shipping");
  });

  it("просроченный доступ обновляется сам", async () => {
    const { google, save, must, db } = await connected();
    await db.update(calendarConnections).set({ expiresAt: new Date(0) });
    await must(save());
    expect(google.calls.at(-1)!.token).toBe("Bearer access-2");
  });

  it("чужие записи, прошедшие дни и завершённые доставки не принимаются", async () => {
    const { google, save, session, addClient, admin, must, act, orderId, complete, clientId } = await connected();
    expect((await save({}, session.courier)).status).toBe(403);
    const foreign = await addClient({ ownerId: admin.id });
    expect((await save({ kind: "client", id: foreign })).status).toBe(404);
    expect((await save({ day: addDays(today(), -1) })).data.fields.day).toBeTruthy();
    expect((await save({ from: "13:00", to: "11:00" })).data.fields.to).toBeTruthy();
    expect(google.calls).toHaveLength(0);
    await must(save({ kind: "client", id: clientId, from: "10:00", to: "10:30" }));
    expect(google.calls[0]!.args.summary).toBe("Связаться с клиентом");
    await must(act(orderId, "pack"));
    await must(act(orderId, "ship"));
    await must(complete(orderId));
    expect((await save()).data.code).toBe("delivery_status");
  });
});

describe("Сервис-аккаунт", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const useAccount = (email: string) => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    vi.stubEnv("GOOGLE_CALENDAR_ID", "shared@calendar.test");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_KEY", Buffer.from(JSON.stringify({ client_email: email, private_key: privateKey.export({ type: "pkcs8", format: "pem" }) })).toString("base64"));
  };

  it("добавляет и переносит событие в общем календаре без входа через Google", async () => {
    const { db, google, save, must } = await connected();
    await db.delete(calendarConnections);
    useAccount("first@accounts.test");
    await must(save());
    expect(await must(save({ day: later }))).toEqual({ isMoved: true });
    expect(google.events.size).toBe(1);
    expect(google.calls.every((item) => item.args.calendarId === "shared@calendar.test")).toBe(true);
    // Временный ключ запрошен один раз, а просьба о нём подписана ключом аккаунта.
    expect(google.assertions).toHaveLength(1);
    const [head, body, signature] = google.assertions[0]!.split(".") as [string, string, string];
    expect(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(body, "base64url").toString())).toMatchObject({ iss: "first@accounts.test", scope: "https://www.googleapis.com/auth/calendar.events" });
  });

  it("обновляет отклонённый ключ, а отозванный доступ виден", async () => {
    const { google, save, must } = await connected();
    useAccount("second@accounts.test");
    await must(save());
    google.state.rejectedToken = google.calls.at(-1)!.token;
    await must(save({ day: later }));
    expect(google.assertions).toHaveLength(2);
    google.state.rejectedToken = google.calls.at(-1)!.token;
    google.state.isRevoked = true;
    expect((await save()).data.code).toBe("calendar_revoked");
  });

  it("испорченный ключ не ломает CRM и в журнал не попадает", async () => {
    const { db, save } = await connected();
    await db.delete(calendarConnections);
    useAccount("third@accounts.test");
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_KEY", "secret-broken-key");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await save()).data.code).toBe("calendar_disabled");
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-broken-key");
    log.mockRestore();
  });
});

describe("Подтверждение Google", () => {
  it("без ответа человека событие не появляется, а после «Разрешить» создаётся одно", async () => {
    const { google, save, must, db, delivery } = await connected();
    google.state.asks = true;
    const { question } = await must(save());
    expect(question).toMatchObject({ title: "Разрешить CRM?", options: [{ value: "ALLOW_ONCE", label: "Разрешить один раз" }] });
    expect(google.events.size).toBe(0);
    expect((await calendarDraft(db, delivery, { day: tomorrow }))!.saved).toMatchObject({ isSaved: false });
    const approval = { state: question.state, choice: "ALLOW_ONCE" };
    expect(await must(save({ approval }))).toEqual({ isMoved: false });
    expect(google.events.size).toBe(1);
    // Перенос — новое действие, и прежний ответ для него не годится.
    const next = await must(save({ day: later, approval }));
    expect([...google.events.values()][0]).toMatchObject({ startTime: `${tomorrow}T11:00:00` });
    expect(await must(save({ day: later, approval: { state: next.question.state, choice: "ALLOW_ONCE" } }))).toEqual({ isMoved: true });
    expect([...google.events.values()]).toMatchObject([{ startTime: `${later}T11:00:00` }]);
  });

  it("«Разрешать всегда» видит и выбирает только администратор", async () => {
    const { google, save, must, session } = await connected();
    google.state.asks = true;
    const { question } = await must(save({}, session.admin));
    expect(question.options.map((item: Row) => item.value)).toEqual(["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS"]);
    expect((await save({ approval: { state: question.state, choice: "ALLOW_TOOL_ALWAYS" } })).status).toBe(403);
    expect((await save({ approval: { state: question.state, choice: "DENY_ONCE" } })).status).toBe(400);
    expect(google.events.size).toBe(0);
  });
});
