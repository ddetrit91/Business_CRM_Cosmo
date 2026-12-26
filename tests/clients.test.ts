import { beforeEach, expect, test } from "vitest";
import { addDays, today } from "@/server/dates";
import { clientAssignments, clients, employees } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { seedDemo } from "../scripts/demo-data";
import { api, call, createTestDb, signIn } from "./helpers";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
let admin: string;
let manager: string;
beforeEach(async () => {
  ctx = await createTestDb();
  [admin, manager] = await Promise.all([signIn("boss"), signIn("manager")]);
});

const PERSON = { fullName: "Дилноза Каримова", phone: "00 000-01-01" };
const add = (session: string, extra = {}) => call(session, "POST", "/clients", { ...PERSON, ...extra });
const names = async (session: string, query = "") => (await call(session, "GET", `/clients${query}`)).data.items.map((row: { fullName: string }) => row.fullName);

test("менеджер видит и меняет только своих клиентов, чужой для него не существует", async () => {
  const own = (await add(manager)).data.id;
  const foreign = (await add(admin, { fullName: "Элина Назарова", phone: "+998 00 000 01 02" })).data.id;
  expect(await names(manager)).toEqual(["Дилноза Каримова"]);
  expect(await names(manager, `?owner=${ctx.admin.id}`)).toEqual([]);
  expect(await names(admin)).toEqual(["Дилноза Каримова", "Элина Назарова"]);

  expect((await call(manager, "GET", `/clients/${own}`)).data).toMatchObject({ phone: "+998000000101", ownerId: ctx.manager.id, creditLimit: 0 });
  expect((await call(manager, "GET", `/clients/${foreign}`)).status).toBe(404);
  expect((await call(manager, "PATCH", `/clients/${foreign}`, { notes: "x" })).status).toBe(404);
  expect((await call(manager, "GET", "/clients/not-a-uuid")).status).toBe(404);
});

test("курьеру и без входа клиенты закрыты", async () => {
  const id = (await add(admin)).data.id;
  const courier = await signIn("courier");
  for (const [method, url, body] of [["GET", "/clients"], ["GET", `/clients/${id}`], ["POST", "/clients", PERSON], ["PATCH", `/clients/${id}`, {}], ["POST", `/clients/${id}/transfer`, {}]] as const) {
    expect((await call(courier, method, url, body)).status, url).toBe(403);
    expect((await call(undefined, method, url, body)).status, url).toBe(401);
  }
});

test("занятый телефон: менеджеру не раскрывается, чей это клиент", async () => {
  await add(admin);
  const other = await add(manager, { fullName: "Другое Имя", phone: "(998) 00 000 01 01" });
  expect(other.status).toBe(409);
  expect(other.data.fields.phone).toContain("администратору");
  expect(JSON.stringify(other.data)).not.toMatch(/Дилноза|Тест Админ/);
  expect((await add(admin)).data.fields.phone).not.toContain("администратору");

  const own = (await add(manager, { phone: "00 000-01-02" })).data.id;
  expect((await call(manager, "PATCH", `/clients/${own}`, { phone: PERSON.phone })).status).toBe(409);
  expect((await call(manager, "PATCH", `/clients/${own}`, { phone: "000000102" })).status).toBe(200);
});

test("неверные данные отмечаются по полям", async () => {
  const { status, data } = await add(manager, { fullName: "Я", phone: "12345", extraPhone: "abc", nextContactOn: "2026-13-01", addresses: [{ label: "", address: "" }] });
  expect(status).toBe(400);
  expect(Object.keys(data.fields).sort()).toEqual(["addresses.0.address", "addresses.0.label", "extraPhone", "fullName", "nextContactOn", "phone"]);
});

test("лимит долга и ответственного задаёт только администратор", async () => {
  expect((await add(manager, { creditLimit: 500_000 })).status).toBe(403);
  expect((await add(manager, { ownerId: ctx.admin.id })).status).toBe(403);
  const id = (await add(manager)).data.id;
  expect((await call(manager, "PATCH", `/clients/${id}`, { creditLimit: 500_000 })).status).toBe(403);
  expect((await call(manager, "POST", `/clients/${id}/transfer`, { ownerId: ctx.admin.id })).status).toBe(403);
  expect((await call(admin, "PATCH", `/clients/${id}`, { creditLimit: 500_000 })).status).toBe(200);

  const { items } = await (await api.audit(admin)).json();
  expect(items.find((row: { action: string }) => row.action === "client_updated")).toMatchObject({ before: { creditLimit: 0 }, after: { creditLimit: 500_000 } });
});

test("правка одного поля не стирает остальные, основной адрес всегда один", async () => {
  const addresses = [{ label: "Дом", address: "Улица Примерная, 1" }, { label: "Салон", address: "Улица Образцовая, 2", isMain: true }];
  const id = (await add(manager, { salon: "Кабинет", notes: "Заметка", nextContactOn: today(), addresses })).data.id;
  await call(manager, "PATCH", `/clients/${id}`, { salon: "" });
  const { data } = await call(manager, "GET", `/clients/${id}`);
  expect(data).toMatchObject({ salon: null, notes: "Заметка", nextContactOn: today(), language: "ru" });
  expect(data.addresses.map((row: { label: string; isMain: boolean }) => [row.label, row.isMain])).toEqual([["Салон", true], ["Дом", false]]);

  await call(manager, "PATCH", `/clients/${id}`, { addresses: addresses.map((row) => ({ ...row, isMain: true })) });
  expect((await call(manager, "GET", `/clients/${id}`)).data.addresses.filter((row: { isMain: boolean }) => row.isMain)).toHaveLength(1);
});

test("поиск по имени и телефону, список «пора связаться», архив", async () => {
  const id = (await add(manager, { nextContactOn: addDays(today(), -1) })).data.id;
  await add(manager, { fullName: "Мадина Рустамова", phone: "00 000-02-02", nextContactOn: addDays(today(), 1) });
  expect(await names(manager, `?q=${encodeURIComponent("дилноза")}`)).toEqual(["Дилноза Каримова"]);
  expect(await names(manager, `?q=${encodeURIComponent("000-02 02")}`)).toEqual(["Мадина Рустамова"]);
  expect(await names(manager, "?state=contact")).toEqual(["Дилноза Каримова"]);
  await call(manager, "PATCH", `/clients/${id}`, { status: "archived" });
  expect(await names(manager)).toEqual(["Мадина Рустамова"]);
  expect(await names(manager, "?state=archived")).toEqual(["Дилноза Каримова"]);
});

test("передача клиента: прежний менеджер теряет доступ, история и журнал сохраняются", async () => {
  const id = (await add(manager)).data.id;
  expect((await call(admin, "POST", `/clients/${id}/transfer`, { ownerId: ctx.courier.id })).data.fields).toHaveProperty("ownerId");
  expect((await call(admin, "POST", `/clients/${id}/transfer`, { ownerId: ctx.manager.id })).status).toBe(400);
  expect((await call(admin, "POST", `/clients/${id}/transfer`, { ownerId: ctx.admin.id })).data).toEqual({ ownerName: "Тест Админ" });
  expect((await call(manager, "GET", `/clients/${id}`)).status).toBe(404);
  const { data } = await call(admin, "GET", `/clients/${id}`);
  expect(data.assignments).toMatchObject([{ fromName: "Тест Менеджер", toName: "Тест Админ", actorName: "Тест Админ" }, { fromName: null, toName: "Тест Менеджер" }]);
  await expect(ctx.db.delete(clientAssignments)).rejects.toThrow();
});

test("сотрудника с клиентами нельзя заблокировать, пока не выбран новый ответственный", async () => {
  await add(manager);
  await add(manager, { phone: "00 000-01-02" });
  for (const body of [{ status: "blocked" }, { access: "courier" }]) {
    const response = await api.update(ctx.manager.id, body, admin);
    expect(response.status).toBe(409);
    expect((await response.json()).fields).toHaveProperty("transferClientsTo");
  }
  expect((await api.update(ctx.manager.id, { status: "blocked", transferClientsTo: ctx.courier.id }, admin)).status).toBe(400);
  const [untouched] = await ctx.db.select().from(employees).where(eq(employees.id, ctx.manager.id));
  expect(untouched?.status).toBe("active");

  expect((await api.update(ctx.manager.id, { status: "blocked", transferClientsTo: ctx.admin.id }, admin)).status).toBe(200);
  expect((await ctx.db.select().from(clients)).map((client) => client.ownerId)).toEqual([ctx.admin.id, ctx.admin.id]);
  expect((await add(admin, { phone: "00 000-01-03", ownerId: ctx.manager.id })).data.fields).toHaveProperty("ownerId");
});

test("вымышленные данные загружаются один раз", async () => {
  const actor = { ...ctx.admin, ip: null };
  expect(await seedDemo(ctx.db, actor, ctx.manager.id, ctx.courier.id)).toEqual({ products: true, clients: true, orders: true });
  expect(await seedDemo(ctx.db, actor, ctx.manager.id, ctx.courier.id)).toEqual({ products: false, clients: false, orders: false });
  expect((await call(admin, "GET", "/products")).data.total).toBe(10);
  expect((await call(admin, "GET", "/stock/lots?state=expired")).data.items).toHaveLength(1);
  expect(await names(manager)).toHaveLength(3);
});
