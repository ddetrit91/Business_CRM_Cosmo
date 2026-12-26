import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "../audit/service";
import type { Db } from "../db/client";
import { employees, sessions, type Employee } from "../db/schema";
import { AppError, fieldError } from "../errors";
import type { Actor } from "./actor";
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from "./password";
import { releaseAttempt, reserveAttempt, resetAttempts } from "./throttle";

const HOUR = 3_600_000;
const SESSION_LIFETIME = { default: 12 * HOUR, courier: 7 * 24 * HOUR };
const ATTEMPTS_PER_LOGIN = 5;
const ATTEMPTS_PER_IP = 30;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const loginInput = z.object({
  login: z.string("required").trim().toLowerCase().min(1, "required").max(64, "login_format"),
  password: z.string("required").min(1, "required").max(PASSWORD_MAX, "password_long"),
});

export const newPassword = z
  .string("required")
  .min(PASSWORD_MIN, "password_short")
  .max(PASSWORD_MAX, "password_long");

export const changePasswordInput = z.object({
  currentPassword: z.string("required").min(1, "required").max(PASSWORD_MAX, "password_long"),
  newPassword,
});

export async function login(db: Db, input: z.infer<typeof loginInput>, ip: string | null) {
  const loginKey = `login:${input.login}`;
  const ipKey = ip ? `ip:${ip}` : null;
  if (ipKey) await reserveAttempt(db, ipKey, ATTEMPTS_PER_IP);
  await reserveAttempt(db, loginKey, ATTEMPTS_PER_LOGIN);

  const [employee] = await db.select().from(employees).where(eq(employees.login, input.login));
  const passwordMatches = await verifyPassword(employee?.passwordHash, input.password);

  if (!employee || !passwordMatches || employee.status === "blocked") {
    // Неизвестный логин не записываем: туда по ошибке могли ввести пароль.
    await writeAudit(db, {
      actorId: null,
      action: "login_failed",
      entityType: "employee",
      entityId: employee?.id,
      entityName: employee?.fullName,
      ip,
    });
    // О блокировке сообщаем только тому, кто знает пароль.
    throw employee && passwordMatches ? new AppError(403, "account_blocked") : new AppError(401, "invalid_credentials");
  }

  await resetAttempts(db, loginKey);
  if (ipKey) await releaseAttempt(db, ipKey);

  const now = new Date();
  const lifetime = employee.jobType === "courier" ? SESSION_LIFETIME.courier : SESSION_LIFETIME.default;
  const expiresAt = new Date(now.getTime() + lifetime);
  const token = randomBytes(32).toString("base64url");

  await db.transaction(async (tx) => {
    // Пока проверялся пароль, администратор мог сменить его или заблокировать сотрудника.
    const [current] = await tx.select().from(employees).where(eq(employees.id, employee.id)).for("no key update");
    if (current?.passwordHash !== employee.passwordHash) throw new AppError(401, "invalid_credentials");
    if (current.status === "blocked") throw new AppError(403, "account_blocked");

    await tx.delete(sessions).where(lt(sessions.expiresAt, now));
    await tx.insert(sessions).values({ tokenHash: hashToken(token), employeeId: employee.id, expiresAt });
    await tx.update(employees).set({ lastLoginAt: now }).where(eq(employees.id, employee.id));
    await writeAudit(tx, {
      actorId: employee.id,
      action: "login",
      entityType: "employee",
      entityId: employee.id,
      entityName: employee.fullName,
      ip,
    });
  });
  return { token, expiresAt, employee: withoutHash({ ...employee, lastLoginAt: now }) };
}

/** Заблокированный сотрудник не проходит, даже если сессия ещё не удалена. */
export async function findActor(db: Db, token: string | undefined): Promise<Actor | null> {
  if (!token) return null;
  const [row] = await db
    .select({ employee: employees })
    .from(sessions)
    .innerJoin(employees, eq(employees.id, sessions.employeeId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        gt(sessions.expiresAt, new Date()),
        eq(employees.status, "active"),
      ),
    );
  return row ? withoutHash(row.employee) : null;
}

export async function logout(db: Db, token: string | undefined) {
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

/** Меняет свой пароль и завершает все сессии, кроме текущей. */
export async function changePassword(
  db: Db,
  actor: Actor,
  token: string,
  input: z.infer<typeof changePasswordInput>,
) {
  const throttleKey = `password:${actor.id}`;
  await reserveAttempt(db, throttleKey, ATTEMPTS_PER_LOGIN);
  const [employee] = await db.select().from(employees).where(eq(employees.id, actor.id));
  if (!employee || !(await verifyPassword(employee.passwordHash, input.currentPassword))) {
    throw fieldError("currentPassword", "password_wrong");
  }
  await resetAttempts(db, throttleKey);
  if (input.currentPassword === input.newPassword) throw fieldError("newPassword", "password_same");

  const passwordHash = await hashPassword(input.newPassword);
  await db.transaction(async (tx) => {
    // Сверяем прежний хеш: пароль, только что заданный администратором, перезаписать нельзя.
    const [updated] = await tx
      .update(employees)
      .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
      .where(and(eq(employees.id, actor.id), eq(employees.passwordHash, employee.passwordHash)))
      .returning({ id: employees.id });
    if (!updated) throw fieldError("currentPassword", "password_wrong");
    await tx
      .delete(sessions)
      .where(and(eq(sessions.employeeId, actor.id), ne(sessions.tokenHash, hashToken(token))));
    await writeAudit(tx, {
      actorId: actor.id,
      action: "password_changed",
      entityType: "employee",
      entityId: actor.id,
      entityName: actor.fullName,
      ip: actor.ip,
    });
  });
}

export function withoutHash({ passwordHash: _, ...employee }: Employee): Omit<Employee, "passwordHash"> {
  return employee;
}
