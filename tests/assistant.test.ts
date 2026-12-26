import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replaceAiFetch } from "@/server/assistant/gemini";
import { ANALYTICS_TOOLS, CLIENT_TOOLS, ORDER_TOOLS, STOCK_TOOLS } from "@/server/assistant/tools";
import { today } from "@/server/dates";
import { aiMessages, clients } from "@/server/db/schema";
import { call } from "./helpers";
import { createShop } from "./order-helpers";

type Block = Record<string, any>;
type Plan = Record<string, [tool: string, input: object][]>;
type AiRequest = { tools: { functionDeclarations: Block[] }[]; toolConfig: Block; contents: { role: string; parts: Block[] }[] };
const toolsOf = (request: AiRequest) => request.tools.flatMap((tool) => tool.functionDeclarations);

const week = { period: "7d", from: null, to: null };

/** Вымышленная модель: спрашивает специалистов и вызывает функции по плану, а в ответ отдаёт то, что они вернули. */
function createModel(plan: Plan) {
  const requests: AiRequest[] = [];
  const state = { status: 200, failures: Infinity, finishReason: null as string | null, blockReason: null as string | null, isEndless: false };
  let count = 0;
  const reply = (parts: Block[], finishReason = "STOP") => Response.json({ candidates: [{ content: { role: "model", parts }, finishReason }] });
  replaceAiFetch((async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as AiRequest;
    requests.push(body);
    if (state.status !== 200 && state.failures-- > 0) return Response.json({ error: { code: state.status, message: `сбой: ${question}`, status: "INTERNAL" } }, { status: state.status });
    if (state.blockReason) return Response.json({ promptFeedback: { blockReason: state.blockReason } });
    if (state.finishReason) return reply([], state.finishReason);
    const results = body.contents.at(-1)!.parts.flatMap((part) => (part.functionResponse ? [part.functionResponse.response] : []));
    const isMain = toolsOf(body).some((tool) => tool.name === "ask_analytics");
    // Размышления модели в ответ сотруднику попасть не должны.
    if (results.length > 0 && !state.isEndless) return reply([{ text: "размышления модели", thought: true }, { text: results.map(({ output, error }) => error ?? (typeof output === "string" ? output : JSON.stringify(output))).join("\n"), thoughtSignature: "подпись" }]);
    count += 1;
    const calls = isMain ? Object.keys(plan).map((name) => [name, { task: "вопрос" }] as const) : Object.entries(plan).find(([name]) => toolsOf(body).some((tool) => plan[name]!.some(([own]) => own === tool.name)))![1];
    return reply(calls.map(([name, input], index) => ({ functionCall: { id: `call_${count}_${index}`, name, args: input }, thoughtSignature: `подпись_${count}_${index}` })));
  }) as typeof fetch);
  return { requests, state };
}

const ask = (session: string, body: object) => call(session, "POST", "/assistant/messages", body);
const question = "Как дела на этой неделе?";

beforeEach(() => vi.stubEnv("GEMINI_API_KEY", "only-for-tests"));
afterEach(() => {
  vi.unstubAllEnvs();
  replaceAiFetch(undefined);
});

async function sold() {
  const shop = await createShop();
  const id = await shop.confirmed();
  await shop.must(shop.pay(id, 200_000));
  await shop.must(shop.act(id, "pack"));
  await shop.must(shop.act(id, "ship"));
  await shop.must(shop.complete(id));
  return shop;
}

describe("Ответы ассистента", () => {
  it("выручка совпадает с главной страницей для обеих ролей", async () => {
    const { session, must } = await sold();
    createModel({ ask_analytics: [["get_revenue", week]] });
    for (const who of [session.admin, session.manager]) {
      const { answer, sources } = await must(ask(who, { question }));
      const { current } = (await call(who, "GET", "/analytics/summary?period=7d")).data;
      expect(JSON.parse(answer).current).toMatchObject({ revenue: current.revenue, netRevenue: current.netRevenue, deliveredOrders: 1 });
      expect(current.revenue).toBe(200_000);
      expect(sources).toEqual([{ page: "home", href: expect.stringContaining(`to=${today()}`), from: expect.any(String), to: today() }]);
    }
  });

  it("прибыль и чужие результаты менеджеру не достаются", async () => {
    const { session, must, manager, admin } = await sold();
    createModel({ ask_analytics: [["get_profit", week], ["get_employee_performance", week], ["get_revenue", week], ["get_top_products", week]] });
    const own = (await must(ask(session.manager, { question }))).answer as string;
    expect(own).toContain("Эти данные доступны только администратору");
    expect(own).not.toMatch(/profit|receivedMoney|"grossProfit"/i);
    expect(own).not.toContain(admin.fullName);
    const all = (await must(ask(session.admin, { question }))).answer as string;
    expect(all).toContain('"grossProfit":100000');
    expect(all).toContain(manager.fullName);
  });

  it("чужих клиентов и заказов для менеджера не существует", async () => {
    const { session, must, addClient, create, admin, order } = await sold();
    const foreign = await addClient({ ownerId: admin.id, fullName: "Чужая Клиентка" });
    const { number } = await order(await create({ clientId: foreign }, session.admin));
    createModel({ ask_clients: [["get_client_summary", { client: "Чужая" }], ["get_debtors", {}]], ask_orders: [["get_order", { number }], ["find_orders", { state: "all", search: "Чужая", from: null, to: null }]] });
    const own = (await must(ask(session.manager, { question }))).answer as string;
    expect(own).not.toContain("Чужая Клиентка");
    expect(own).toContain("Не найдено");
    expect((await must(ask(session.admin, { question }))).answer).toContain("Чужая Клиентка");
  });

  it("телефоны, адреса, заметки и комментарии модели не передаются", async () => {
    const shop = await sold();
    await shop.db.update(clients).set({ notes: "Тайная заметка", messenger: "@tainyi" }).where(eq(clients.id, shop.clientId));
    const id = await shop.create({ comment: "Тайный комментарий" });
    const { number } = await shop.order(id);
    const { requests } = createModel({
      ask_clients: [["find_clients", { search: null, state: "all" }], ["get_client_summary", { client: "Тест Клиент" }], ["get_bonus_balance", { client: "Тест Клиент" }], ["get_inactive_clients", {}], ["get_debtors", {}]],
      ask_orders: [["get_order", { number }], ["find_orders", { state: "all", search: null, from: null, to: null }], ["get_delivery_status", {}], ["get_unpaid_orders", { kind: "debt" }]],
      ask_stock: [["get_stock", { product: "AA-1" }], ["get_low_stock", {}], ["get_expiring_stock", {}], ["get_stock_movements", { product: "AA-1" }], ["get_slow_products", { days: "30" }]],
      ask_analytics: [["get_order_stats", week], ["get_returns", week]],
    });
    const { answer } = await shop.must(ask(shop.session.admin, { question }));
    expect(answer).toContain("Тест Клиент");
    const sent = JSON.stringify(requests);
    for (const secret of ["998", "Примерная", "Тайн", "tainyi"]) expect(sent).not.toContain(secret);
    expect(answer).not.toMatch(/Не удалось|Неверные/);
  });

  it("функции не принимают лишних параметров, а схемы закрыты", async () => {
    const { db, manager } = await createShop();
    const tools = [...ANALYTICS_TOOLS, ...ORDER_TOOLS, ...CLIENT_TOOLS, ...STOCK_TOOLS];
    expect(tools).toHaveLength(20);
    const [revenue] = ANALYTICS_TOOLS;
    await expect(revenue!.run({ db, actor: manager }, { ...week, ownerId: manager.id })).rejects.toThrow();
    await expect(revenue!.run({ db, actor: manager }, { period: "custom", from: "2026-13-45", to: "вчера" })).rejects.toThrow();
    const { requests } = createModel({ ask_stock: [["get_low_stock", {}]] });
    await ask((await createShop()).session.admin, { question });
    for (const { toolConfig } of requests) expect(toolConfig).toEqual({ functionCallingConfig: { mode: "VALIDATED" } });
    for (const { name, parametersJsonSchema } of requests.flatMap(toolsOf)) {
      if (name === "get_low_stock") expect(parametersJsonSchema).toBeUndefined();
      else if (parametersJsonSchema) expect(parametersJsonSchema).toMatchObject({ type: "object", additionalProperties: false, required: Object.keys(parametersJsonSchema.properties) });
    }
  });

  it("ответ модели возвращается ей без изменений, размышления сотруднику не видны", async () => {
    const { session, must } = await createShop();
    const { requests } = createModel({ ask_stock: [["get_low_stock", {}], ["get_expiring_stock", {}]] });
    const { answer } = await must(ask(session.admin, { question }));
    expect(answer).not.toContain("размышления");
    // Вопрос специалисту, его ответ после двух функций.
    const [, asked, results] = requests[2]!.contents;
    expect(asked).toMatchObject({ role: "model", parts: [{ functionCall: { name: "get_low_stock" }, thoughtSignature: "подпись_2_0" }, { functionCall: { name: "get_expiring_stock" }, thoughtSignature: "подпись_2_1" }] });
    expect(results).toMatchObject({ role: "user", parts: [{ functionResponse: { id: "call_2_0", name: "get_low_stock" } }, { functionResponse: { id: "call_2_1", name: "get_expiring_stock" } }] });
  });
});

describe("Разговор", () => {
  it("помнит прошлые вопросы и виден только автору", async () => {
    const { session, must } = await createShop();
    const { requests } = createModel({ ask_stock: [["get_low_stock", {}]] });
    const first = await must(ask(session.manager, { question: "Что заканчивается?" }));
    await must(ask(session.manager, { question: "А подробнее?", conversationId: first.conversationId }));
    expect(requests.at(-1)!.contents.slice(0, 3)).toEqual([{ role: "user", parts: [{ text: "Что заканчивается?" }] }, { role: "model", parts: [{ text: first.answer }] }, { role: "user", parts: [{ text: "А подробнее?" }] }]);
    expect((await call(session.manager, "GET", "/assistant/conversations")).data).toHaveLength(1);
    expect((await call(session.admin, "GET", "/assistant/conversations")).data).toHaveLength(0);
    expect((await call(session.admin, "GET", `/assistant/conversations/${first.conversationId}`)).status).toBe(404);
    expect((await ask(session.admin, { question, conversationId: first.conversationId })).status).toBe(404);
    expect((await ask(session.courier, { question })).status).toBe(403);
  });

  it("при смене доступа прежние ответы удаляются", async () => {
    const { session, must, db, manager } = await createShop();
    createModel({ ask_stock: [["get_low_stock", {}]] });
    await must(ask(session.manager, { question }));
    await must(call(session.admin, "PATCH", `/employees/${manager.id}`, { fullName: "Новое Имя" }));
    expect(await db.select().from(aiMessages)).toHaveLength(1);
    await must(call(session.admin, "PATCH", `/employees/${manager.id}`, { access: "admin" }));
    expect(await db.select().from(aiMessages)).toHaveLength(0);
  });

  it("после сбоя вопрос можно повторить, и он не задваивается", async () => {
    const { session, must, db } = await createShop();
    const model = createModel({ ask_stock: [["get_low_stock", {}]] });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    model.state.status = 500;
    const failed = await must(ask(session.manager, { question }));
    expect(failed).toMatchObject({ answer: null, problem: "unavailable" });
    // Вопрос сотрудника в журнал сервера не попадает.
    expect(log.mock.calls).toEqual([["[assistant] Gemini: 500 INTERNAL"]]);
    log.mockRestore();
    model.state.status = 200;
    model.state.finishReason = "SAFETY";
    expect(await must(ask(session.manager, { messageId: failed.id }))).toMatchObject({ id: failed.id, problem: "refused" });
    model.state.finishReason = null;
    expect((await ask(session.admin, { messageId: failed.id })).status).toBe(404);
    expect(await must(ask(session.manager, { messageId: failed.id }))).toMatchObject({ id: failed.id, problem: null, answer: expect.any(String) });
    expect((await ask(session.manager, { messageId: failed.id })).status).toBe(404);
    expect(await db.select().from(aiMessages)).toMatchObject([{ attempts: 3 }]);
  });

  it("временный сбой повторяет сам, неверный ключ — нет", async () => {
    const { session, must } = await createShop();
    const model = createModel({ ask_stock: [["get_low_stock", {}]] });
    Object.assign(model.state, { status: 503, failures: 1 });
    expect(await must(ask(session.manager, { question }))).toMatchObject({ problem: null, answer: expect.any(String) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(model.state, { status: 400, failures: Infinity });
    model.requests.length = 0;
    expect((await must(ask(session.manager, { question }))).problem).toBe("unavailable");
    expect(model.requests).toHaveLength(1);
    log.mockRestore();
  });

  it("различает отказ, слишком длинный ответ и сбой", async () => {
    const { session, must } = await createShop();
    const model = createModel({ ask_stock: [["get_low_stock", {}]] });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    model.state.blockReason = "PROHIBITED_CONTENT";
    expect((await must(ask(session.manager, { question }))).problem).toBe("refused");
    model.state.blockReason = null;
    for (const [finishReason, problem] of [["MAX_TOKENS", "too_long"], ["MALFORMED_FUNCTION_CALL", "unavailable"]] as const) {
      model.state.finishReason = finishReason;
      expect((await must(ask(session.manager, { question }))).problem).toBe(problem);
    }
    log.mockRestore();
  });

  it("останавливается после двенадцати обращений к модели", async () => {
    const { session, must } = await createShop();
    const model = createModel({ ask_stock: [["get_low_stock", {}]] });
    model.state.isEndless = true;
    expect((await must(ask(session.manager, { question }))).problem).toBe("too_long");
    expect(model.requests).toHaveLength(12);
  });

  it("соблюдает дневной предел и один вопрос за раз", async () => {
    const { session, must } = await createShop();
    createModel({ ask_stock: [["get_low_stock", {}]] });
    await must(call(session.admin, "PATCH", "/settings", { aiQuestionsPerDay: 2 }));
    const results = await Promise.all([ask(session.manager, { question }), ask(session.manager, { question })]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    await must(ask(session.manager, { question }));
    const limited = await ask(session.manager, { question });
    expect([limited.status, limited.data.code]).toEqual([429, "ai_limit"]);
    await must(ask(session.admin, { question }));
  });

  it("без ключа отключён, остальное работает", async () => {
    const { session } = await createShop();
    vi.stubEnv("GEMINI_API_KEY", "");
    expect((await ask(session.admin, { question })).data.code).toBe("ai_disabled");
    expect((await call(session.admin, "GET", "/orders")).status).toBe(200);
  });
});
