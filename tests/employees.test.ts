import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { auditLog, employees } from "@/server/db/schema";
import { api, createTestDb, PASSWORD, signIn } from "./helpers";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  ctx = await createTestDb();
});

const NEW = { fullName: "Зумрад Каримова", position: "Менеджер", login: "Zumrad", password: "temporary-1", access: "manager", status: "active" };

test("сотрудники не управляют сотрудниками и не видят журнал", async () => {
  for (const login of ["manager", "courier"]) {
    const session = await signIn(login);
    const responses = await Promise.all([
      api.employees(session),
      api.create(NEW, { session }),
      api.update(ctx.manager.id, { access: "admin" }, session),
      api.audit(session),
    ]);
    expect(responses.map((response) => response.status)).toEqual([403, 403, 403, 403]);
  }
  expect((await api.employees()).status).toBe(401);
  expect(await ctx.db.select().from(employees)).toHaveLength(3);
});

test("админ добавляет сотрудника, тот обязан сменить временный пароль", async () => {
  const session = await signIn("boss");
  const response = await api.create(NEW, { session });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ login: "zumrad", access: "manager", mustChangePassword: true });

  const own = await signIn("zumrad", NEW.password);
  expect((await api.employees(own)).status).toBe(403);
  expect((await (await api.employees(own)).json()).code).toBe("password_change_required");
  await api.password(own, { currentPassword: NEW.password, newPassword: "my-own-password" });
  expect((await (await api.employees(own)).json()).code).toBe("forbidden");
});

test("неверные данные отмечаются по полям, занятый логин не принимается", async () => {
  const session = await signIn("boss");
  const invalid = await api.create({ fullName: "", position: "", login: "логин", password: "123", access: "root", status: "active" }, { session });
  expect(invalid.status).toBe(400);
  expect(Object.keys((await invalid.json()).fields).sort()).toEqual(["access", "fullName", "login", "password", "position"]);

  const taken = await api.create({ ...NEW, login: "MANAGER" }, { session });
  expect(taken.status).toBe(409);
  expect((await taken.json()).fields).toHaveProperty("login");
  expect((await api.update(ctx.courier.id, { login: "manager" }, session)).status).toBe(409);
});

test("админ меняет имя, должность, логин и доступ", async () => {
  const session = await signIn("boss");
  const response = await api.update(ctx.manager.id, { fullName: "Новое Имя", position: "Старший менеджер", login: "senior", access: "courier" }, session);
  expect(await response.json()).toMatchObject({ fullName: "Новое Имя", position: "Старший менеджер", login: "senior", access: "courier" });
  expect((await api.login("manager", PASSWORD)).status).toBe(401);
  expect((await api.login("senior", PASSWORD)).status).toBe(200);
});

test("блокировка сразу завершает вход, разблокировка возвращает доступ", async () => {
  const [admin, manager] = [await signIn("boss"), await signIn("manager")];
  await api.update(ctx.manager.id, { status: "blocked" }, admin);
  expect((await api.me(manager)).status).toBe(401);

  const blocked = await api.login("manager", PASSWORD);
  expect([blocked.status, (await blocked.json()).code]).toEqual([403, "account_blocked"]);
  expect((await (await api.login("manager", "wrong-password")).json()).code).toBe("invalid_credentials");
  const { items } = await (await api.audit(admin)).json();
  expect(items.filter((item: { action: string }) => item.action === "login_failed")).toHaveLength(2);

  await api.update(ctx.manager.id, { status: "active" }, admin);
  expect((await api.login("manager", PASSWORD)).status).toBe(200);
});

test("новый пароль от админа завершает сессии и становится временным", async () => {
  const [admin, manager] = [await signIn("boss"), await signIn("manager")];
  expect((await api.update(ctx.manager.id, { password: "issued-by-admin" }, admin)).status).toBe(200);
  expect((await api.me(manager)).status).toBe(401);
  expect((await api.login("manager", PASSWORD)).status).toBe(401);
  expect(await (await api.login("manager", "issued-by-admin")).json()).toEqual({ mustChangePassword: true });
});

test("последнего активного админа нельзя заблокировать или понизить", async () => {
  const session = await signIn("boss");
  expect((await api.update(ctx.admin.id, { status: "blocked" }, session)).status).toBe(409);
  expect((await api.update(ctx.admin.id, { access: "manager" }, session)).status).toBe(409);

  await api.update(ctx.manager.id, { access: "admin" }, session);
  const results = await Promise.all([ctx.admin.id, ctx.manager.id].map((id) => api.update(id, { status: "blocked" }, session)));
  const active = await ctx.db.select().from(employees).where(sql`role = 'admin' and status = 'active'`);
  expect(active).toHaveLength(1);
  expect(results.filter((response) => response.status === 200)).toHaveLength(1);
});

test("id заглавными буквами не обходит защиту последнего админа и своего пароля", async () => {
  const session = await signIn("boss");
  const id = ctx.admin.id.toUpperCase();
  expect((await api.update(id, { status: "blocked" }, session)).status).toBe(409);
  expect((await api.update(id, { access: "manager" }, session)).status).toBe(409);
  expect((await api.update(id, { password: "issued-by-admin" }, session)).status).toBe(400);
});

test("несуществующий сотрудник — 404", async () => {
  const session = await signIn("boss");
  expect((await api.update("not-a-uuid", { fullName: "Имя" }, session)).status).toBe(404);
  expect((await api.update("00000000-0000-4000-8000-000000000000", { fullName: "Имя" }, session)).status).toBe(404);
});

test("журнал хранит изменения без паролей, записи нельзя изменить", async () => {
  const session = await signIn("boss");
  await api.update(ctx.manager.id, { position: "Старший менеджер", password: "issued-by-admin" }, session);
  await api.login("секретный-пароль", "wrong-password");

  const { items } = await (await api.audit(session)).json();
  const update = items.find((item: { action: string }) => item.action === "employee_updated");
  expect(update).toMatchObject({ actorName: "Тест Админ", before: { position: "Менеджер" }, after: { position: "Старший менеджер" } });
  expect(items.map((item: { action: string }) => item.action)).toEqual(expect.arrayContaining(["login", "login_failed", "password_reset"]));
  const text = JSON.stringify(items);
  for (const secret of ["issued-by-admin", "argon2", "секретный-пароль"]) expect(text).not.toContain(secret);

  await expect(ctx.db.delete(auditLog)).rejects.toThrow();
  await expect(ctx.db.update(auditLog).set({ action: "x" }).where(eq(auditLog.action, "login"))).rejects.toThrow();
});
