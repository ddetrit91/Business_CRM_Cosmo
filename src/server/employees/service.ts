import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { changes as diff, writeAudit, type AuditAction } from "../audit/service";
import { assertAdmin, type Actor } from "../auth/actor";
import { hashPassword } from "../auth/password";
import { newPassword, withoutHash } from "../auth/service";
import { clientCounts, transferAllClients } from "../clients/service";
import type { Db } from "../db/client";
import { alphabetical } from "../db/query";
import { aiConversations, deliveries, employees, sessions } from "../db/schema";
import { courierLoads } from "../deliveries/queries";
import { transferAssigned } from "../deliveries/service";
import { AppError, fieldError, isUniqueViolation, notFound } from "../errors";
import { courierCash } from "../finance/ledger";
import { id as idInput, optionalPhone } from "../validation";

const fields = {
  fullName: z.string("required").trim().min(2, "name_short").max(100, "too_long"),
  position: z.string("required").trim().min(2, "position_short").max(100, "too_long"),
  /** Рабочий телефон. */
  phone: optionalPhone,
  login: z
    .string("required")
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, "login_format"),
  access: z.enum(["admin", "manager", "courier"], "required"),
  status: z.enum(["active", "blocked"], "required"),
};

export const createEmployeeInput = z.object({ ...fields, phone: optionalPhone.default(null), password: newPassword });
export const updateEmployeeInput = z
  .object({
    ...fields,
    password: newPassword,
    /** Кому отдать клиентов, если сотрудник больше не сможет с ними работать. */
    transferClientsTo: idInput,
    /** Кому отдать доставки, которые курьер ещё не начал. */
    transferDeliveriesTo: idInput,
  })
  .partial();

export type Access = z.infer<typeof fields.access>;

/** «Доступ» в форме — это роль вместе с видом работы. */
const toRole = (access: Access) =>
  access === "admin"
    ? ({ role: "admin", jobType: null } as const)
    : ({ role: "employee", jobType: access } as const);

const accessOf = (employee: Pick<Actor, "role" | "jobType">): Access =>
  employee.role === "admin" ? "admin" : (employee.jobType ?? "manager");

const toView = (employee: Omit<Actor, "ip">) => ({
  id: employee.id,
  fullName: employee.fullName,
  position: employee.position,
  phone: employee.phone,
  login: employee.login,
  access: accessOf(employee),
  status: employee.status,
  mustChangePassword: employee.mustChangePassword,
  lastLoginAt: employee.lastLoginAt,
  createdAt: employee.createdAt,
});
export type EmployeeView = ReturnType<typeof toView>;

export async function listEmployees(db: Db, actor: Actor) {
  assertAdmin(actor);
  const [rows, counts, loads, cash] = await Promise.all([
    db.select().from(employees).orderBy(alphabetical(employees.fullName)),
    clientCounts(db, actor),
    courierLoads(db, actor),
    courierCash(db),
  ]);
  return rows.map((row) => ({ ...toView(withoutHash(row)), clientCount: counts.get(row.id) ?? 0, load: { assigned: 0, withGoods: 0, ...loads.get(row.id), cash: cash.get(row.id) ?? 0 } }));
}

export async function createEmployee(db: Db, actor: Actor, input: z.infer<typeof createEmployeeInput>) {
  assertAdmin(actor);
  const { access, password, ...data } = input;
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(employees)
      .values({ ...data, ...toRole(access), passwordHash })
      .onConflictDoNothing({ target: employees.login })
      .returning();
    if (!created) throw fieldError("login", "login_taken", 409);

    const view = toView(withoutHash(created));
    await writeAudit(tx, {
      actorId: actor.id,
      action: "employee_created",
      entityType: "employee",
      entityId: view.id,
      entityName: view.fullName,
      after: auditFields(view),
      ip: actor.ip,
    });
    return view;
  });
}

export async function updateEmployee(
  db: Db,
  actor: Actor,
  requestedId: string,
  input: z.infer<typeof updateEmployeeInput>,
) {
  assertAdmin(actor);
  if (!z.uuid().safeParse(requestedId).success) throw notFound();
  // База отдаёт id строчными буквами. Без этого «тот же» id не совпал бы при сравнении.
  const id = requestedId.toLowerCase();
  if (input.password && id === actor.id) throw fieldError("password", "own_password_in_profile");
  const passwordHash = input.password ? await hashPassword(input.password) : undefined;

  return db.transaction(async (tx) => {
    // Блокируем всех администраторов сразу: двое не смогут одновременно убрать друг друга.
    const admins = await tx
      .select({ id: employees.id, status: employees.status })
      .from(employees)
      .where(eq(employees.role, "admin"))
      .orderBy(asc(employees.id))
      // Полная блокировка не дала бы другим операциям записать автора и получателя уведомления.
      .for("no key update");
    const [row] = await tx.select().from(employees).where(eq(employees.id, id)).for("no key update");
    if (!row) throw notFound();

    const before = toView(withoutHash(row));
    const { access = before.access, password: _, transferClientsTo, transferDeliveriesTo, ...data } = input;
    const next = { ...before, ...data, access };

    const losesAdmin = before.access === "admin" && (access !== "admin" || next.status === "blocked");
    const otherActiveAdmin = admins.some((admin) => admin.id !== id && admin.status === "active");
    if (losesAdmin && !otherActiveAdmin) throw new AppError(409, "last_admin");

    const [updated] = await tx
      .update(employees)
      .set({
        fullName: next.fullName,
        position: next.position,
        phone: next.phone,
        login: next.login,
        status: next.status,
        ...toRole(access),
        ...(passwordHash && { passwordHash, mustChangePassword: true }),
        updatedAt: new Date(),
      })
      .where(eq(employees.id, id))
      .returning()
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? fieldError("login", "login_taken", 409) : error;
      });
    if (!updated) throw notFound();

    if (next.status === "blocked" || access === "courier") {
      await transferAllClients(tx, actor, id, transferClientsTo, "transferClientsTo");
    }

    if (before.access === "courier" && (next.status === "blocked" || access !== "courier")) {
      await transferAssigned(tx, actor, id, transferDeliveriesTo, "transferDeliveriesTo");
      // Заблокировать можно сразу, это вопрос безопасности. А сменить работу — только когда товар и деньги сданы.
      if (access !== "courier") await assertCourierClear(tx, id);
    }

    // Новый пароль, доступ или блокировка сразу завершают прежние входы.
    if (passwordHash || access !== before.access || next.status === "blocked") {
      await tx.delete(sessions).where(eq(sessions.employeeId, id));
    }

    // В прежних ответах ассистента могли остаться данные, которые новому доступу не положены.
    if (access !== before.access) await tx.delete(aiConversations).where(eq(aiConversations.employeeId, id));

    const view = toView(withoutHash(updated));
    const changes = diff(auditFields(before), auditFields(view));
    const entry = { actorId: actor.id, entityType: "employee", entityId: id, entityName: view.fullName, ip: actor.ip } as const;
    if (Object.keys(changes.after).length > 0) {
      await writeAudit(tx, { ...entry, action: actionFor(before.status, view.status), ...changes });
    }
    if (passwordHash) await writeAudit(tx, { ...entry, action: "password_reset" });
    return view;
  });
}

async function assertCourierClear(tx: Db, courierId: string) {
  const [active] = await tx
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(and(eq(deliveries.courierId, courierId), inArray(deliveries.status, ["in_transit", "failed"])))
    .limit(1);
  const cash = (await courierCash(tx, [courierId])).get(courierId) ?? 0;
  if (active || cash > 0) throw fieldError("access", "courier_not_clear", 409);
}

const auditFields = ({ fullName, position, phone, login, access, status }: EmployeeView) => ({
  fullName,
  position,
  phone,
  login,
  access,
  status,
});

function actionFor(before: EmployeeView["status"], after: EmployeeView["status"]): AuditAction {
  if (before === after) return "employee_updated";
  return after === "blocked" ? "employee_blocked" : "employee_unblocked";
}
