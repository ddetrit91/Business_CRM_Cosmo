import { count, desc, eq } from "drizzle-orm";
import type { Messages } from "@/i18n/config";
import type { Actor } from "../auth/actor";
import { assertAdmin } from "../auth/actor";
import type { Db } from "../db/client";
import { auditLog, employees } from "../db/schema";

export type AuditAction = keyof Messages["audit"]["actions"];

type AuditEntry = {
  actorId: string | null;
  action: AuditAction;
  entityType: "employee" | "product" | "client" | "order" | "return" | "settings" | "report";
  entityId?: string;
  entityName?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  ip?: string | null;
};

/** Пароли и хеши сюда не передаются, только факт их смены. */
export const writeAudit = (db: Db, entry: AuditEntry) => db.insert(auditLog).values(entry);

/** Что изменилось: только отличающиеся поля, было и стало. */
export function changes(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changed = Object.keys(after).filter((key) => before[key] !== after[key]);
  const pick = (source: Record<string, unknown>) => Object.fromEntries(changed.map((key) => [key, source[key]]));
  return { before: pick(before), after: pick(after) };
}

export async function listAudit(db: Db, actor: Actor, { page = 1, pageSize = 50 } = {}) {
  assertAdmin(actor);
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        entityType: auditLog.entityType,
        entityName: auditLog.entityName,
        before: auditLog.before,
        after: auditLog.after,
        ip: auditLog.ip,
        createdAt: auditLog.createdAt,
        actorName: employees.fullName,
      })
      .from(auditLog)
      .leftJoin(employees, eq(employees.id, auditLog.actorId))
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(auditLog),
  ]);
  return { items, page, pages: Math.max(1, Math.ceil((total?.value ?? 0) / pageSize)) };
}
