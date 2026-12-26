import { eq } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";
import { toDesign, toMenu } from "@/i18n/config";
import { auditLog, employees, sessions } from "@/server/db/schema";
import { changePassword, login } from "@/server/auth/service";
import { hashPassword } from "@/server/auth/password";
import { reserveAttempt } from "@/server/auth/throttle";
import { api, createTestDb, PASSWORD, signIn } from "./helpers";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  ctx = await createTestDb();
});

test("админ, менеджер и курьер входят и получают свою роль", async () => {
  for (const [login, role, jobType] of [["boss", "admin", null], ["manager", "employee", "manager"], ["courier", "employee", "courier"]] as const) {
    const me = await (await api.me(await signIn(login))).json();
    expect(me).toMatchObject({ login, role, jobType });
    expect(me).not.toHaveProperty("passwordHash");
  }
});

test("логин не зависит от регистра и пробелов", async () => {
  expect((await api.login("  BOSS ", PASSWORD)).status).toBe(200);
});

test("в базе нет открытых паролей и токенов", async () => {
  const session = await signIn("boss");
  const dump = JSON.stringify([await ctx.db.select().from(employees), await ctx.db.select().from(sessions), await ctx.db.select().from(auditLog)]);
  expect(dump).toContain("$argon2id$");
  expect(dump).not.toContain(PASSWORD);
  expect(dump).not.toContain(session);
});

test("cookie сессии недоступна скриптам", async () => {
  const cookie = (await api.login("boss", PASSWORD)).headers.getSetCookie().find((value) => value.startsWith("crm_session="));
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Lax");
});

test("неверный пароль и неизвестный логин дают одинаковый ответ", async () => {
  const [wrong, unknown] = await Promise.all([api.login("boss", "wrong-password"), api.login("nobody", "wrong-password")]);
  expect([wrong.status, unknown.status]).toEqual([401, 401]);
  expect(await wrong.json()).toEqual(await unknown.json());
});

test("после 5 ошибок вход приостановлен даже с верным паролем, другие логины работают", async () => {
  // Параллельно: одновременные запросы не должны обходить лимит.
  await Promise.all(Array.from({ length: 5 }, () => api.login("boss", "wrong-password")));
  const blocked = await api.login("boss", PASSWORD);
  expect(blocked.status).toBe(429);
  expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect((await api.login("manager", PASSWORD)).status).toBe(200);
});

test("пауза заканчивается, а при новых ошибках растёт", async () => {
  const start = new Date("2027-01-01T00:00:00Z");
  const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
  await reserveAttempt(ctx.db, "k", 2, at(0));
  await reserveAttempt(ctx.db, "k", 2, at(1));
  await expect(reserveAttempt(ctx.db, "k", 2, at(10))).rejects.toMatchObject({ status: 429, details: { retryAfter: 21 } });
  await reserveAttempt(ctx.db, "k", 2, at(32));
  await expect(reserveAttempt(ctx.db, "k", 2, at(33))).rejects.toMatchObject({ details: { retryAfter: 59 } });
});

/** Меняет сотрудника ровно тогда, когда функция уже проверила пароль и открывает транзакцию записи. */
function changeBeforeTransaction(number: number, change: () => Promise<unknown>) {
  let count = 0;
  return new Proxy(ctx.db, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== "transaction") return typeof value === "function" ? value.bind(target) : value;
      return async (...args: Parameters<typeof target.transaction>) => {
        if (++count === number) await change();
        return target.transaction(...args);
      };
    },
  });
}

test("блокировка или новый пароль во время входа не оставляют рабочую сессию", async () => {
  const set = (values: Partial<typeof employees.$inferInsert>) => () =>
    ctx.db.update(employees).set(values).where(eq(employees.id, ctx.manager.id));
  const credentials = { login: "manager", password: PASSWORD };
  const passwordHash = await hashPassword("issued-by-admin");

  // Первая транзакция — счётчик попыток, вторая — создание сессии.
  await expect(login(changeBeforeTransaction(2, set({ status: "blocked" })), credentials, null)).rejects.toMatchObject({ code: "account_blocked" });
  await set({ status: "active" })();
  await expect(login(changeBeforeTransaction(2, set({ passwordHash })), credentials, null)).rejects.toMatchObject({ code: "invalid_credentials" });
  expect(await ctx.db.select().from(sessions)).toHaveLength(0);
});

test("смена своего пароля не перезаписывает пароль, только что заданный админом", async () => {
  const passwordHash = await hashPassword("issued-by-admin");
  const db = changeBeforeTransaction(2, () => ctx.db.update(employees).set({ passwordHash }).where(eq(employees.id, ctx.manager.id)));
  const input = { currentPassword: PASSWORD, newPassword: "attacker-password" };
  await expect(changePassword(db, ctx.manager, "token", input)).rejects.toMatchObject({ status: 400 });
  expect((await api.login("manager", "issued-by-admin")).status).toBe(200);
});

test("язык, выбранный на странице входа, сохраняется за сотрудником", async () => {
  const response = await api.login("manager", PASSWORD, { choice: { locale: "uz-Cyrl" } });
  expect(response.headers.getSetCookie().join()).toContain("crm_locale=uz-Cyrl");
  const [row] = await ctx.db.select().from(employees).where(eq(employees.id, ctx.manager.id));
  expect(row).toMatchObject({ locale: "uz-Cyrl", theme: "system" });
});

test("адресу из заголовка верим только за своим прокси", async () => {
  await api.login("boss", PASSWORD, { ip: "10.0.0.1" });
  process.env.TRUST_PROXY = "1";
  await api.login("boss", PASSWORD, { ip: "6.6.6.6, 10.0.0.2" }).finally(() => delete process.env.TRUST_PROXY);
  const rows = await ctx.db.select({ ip: auditLog.ip }).from(auditLog).orderBy(auditLog.createdAt);
  expect(rows).toEqual([{ ip: null }, { ip: "10.0.0.2" }]);
});

test("в лог сервера не попадают параметры запроса", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await ctx.db.execute("alter table sessions rename to broken");
  expect((await api.login("boss", PASSWORD)).status).toBe(500);
  expect((await api.me("secret-token")).status).toBe(500);
  const text = JSON.stringify(log.mock.calls);
  log.mockRestore();
  expect(text).toContain("42P01");
  expect(text).not.toContain("params");
});

test("выход и истечение срока завершают сессию", async () => {
  const first = await signIn("boss");
  expect((await api.logout(first)).status).toBe(204);
  expect((await api.me(first)).status).toBe(401);

  const second = await signIn("boss");
  await ctx.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
  expect((await api.me(second)).status).toBe(401);
});

test("запрос с чужого сайта отклоняется", async () => {
  expect((await api.login("boss", PASSWORD, { origin: "http://evil.test" })).status).toBe(403);
  expect((await api.login("boss", PASSWORD, { origin: null })).status).toBe(403);
});

test("смена своего пароля завершает другие сессии и требует текущий пароль", async () => {
  const [current, other] = [await signIn("manager"), await signIn("manager")];
  const wrong = await api.password(current, { currentPassword: "wrong-password", newPassword: "new-password-1" });
  expect((await wrong.json()).fields).toHaveProperty("currentPassword");
  const short = await api.password(current, { currentPassword: PASSWORD, newPassword: "short" });
  expect((await short.json()).fields).toHaveProperty("newPassword");

  expect((await api.password(current, { currentPassword: PASSWORD, newPassword: "new-password-1" })).status).toBe(204);
  expect((await api.me(current)).status).toBe(200);
  expect((await api.me(other)).status).toBe(401);
  expect((await api.login("manager", PASSWORD)).status).toBe(401);
  expect((await api.login("manager", "new-password-1")).status).toBe(200);
});

test("язык и тема сохраняются за сотрудником, чужие поля не принимаются", async () => {
  const session = await signIn("manager");
  expect((await api.preferences({ locale: "uz-Cyrl", theme: "dark", role: "admin" }, session)).status).toBe(204);
  const [row] = await ctx.db.select().from(employees).where(eq(employees.id, ctx.manager.id));
  expect(row).toMatchObject({ locale: "uz-Cyrl", theme: "dark", role: "employee" });
  expect((await api.preferences({ theme: "pink" }, session)).status).toBe(400);
});

test("вид интерфейса хранится в браузере и не меняет запись сотрудника", async () => {
  const session = await signIn("manager");
  const response = await api.preferences({ design: "classic" }, session);
  expect(response.status).toBe(204);
  expect(response.headers.get("set-cookie")).toContain("crm_design=classic");
  expect((await api.preferences({ design: "pink" }, session)).status).toBe(400);
  expect(toDesign(undefined)).toBe("new");
  expect(toDesign("classic")).toBe("classic");
  // Меню переключается отдельно от вида.
  const menu = (await api.preferences({ menu: "floating" }, session)).headers.get("set-cookie");
  expect(menu).toContain("crm_menu=floating");
  expect(menu).not.toContain("crm_design");
  expect((await api.preferences({ menu: "pink" }, session)).status).toBe(400);
  expect(toMenu(undefined)).toBe("classic");
  expect(toMenu("floating")).toBe("floating");
});

test("ошибка приходит на языке интерфейса", async () => {
  const response = await api.login("boss", "wrong-password", { locale: "uz-Cyrl" });
  expect((await response.json()).message).toBe("Логин ёки пароль нотўғри");
});
