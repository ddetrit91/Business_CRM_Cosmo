import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNull, like, lte, ne, not, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Messages } from "@/i18n/config";
import type { Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { PAGE_SIZE, pageCount } from "../db/query";
import { employees, notifications } from "../db/schema";
import { page } from "../validation";

export type NotificationType = keyof Messages["notifications"]["types"];
type Notice = {
  type: NotificationType;
  /** Куда ведёт уведомление. Права проверяются при открытии страницы. */
  href: string;
  params?: Record<string, unknown>;
  /** Одно событие — одно уведомление. Без ключа каждый вызов считается новым событием. */
  key?: string;
  admins?: boolean;
  employees?: (string | null | undefined)[];
  /** Автор действия и так о нём знает. */
  except?: string;
};

/** Записывается в той же транзакции, что и само событие: либо есть и то и другое, либо ничего. */
export async function notify(tx: Db, { type, href, params = {}, key, admins, employees: ids = [], except }: Notice) {
  const chosen = ids.filter((id): id is string => Boolean(id));
  if (!admins && chosen.length === 0) return;
  const people = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(
      and(
        eq(employees.status, "active"),
        or(admins ? eq(employees.role, "admin") : undefined, chosen.length > 0 ? inArray(employees.id, chosen) : undefined),
        except ? ne(employees.id, except) : undefined,
      ),
    );
  if (people.length === 0) return;
  const eventKey = key ?? `${type}:${randomUUID()}`;
  await tx
    .insert(notifications)
    .values(people.map(({ id: employeeId }) => ({ employeeId, type, href, params, eventKey })))
    // О том же случае второй раз не сообщаем, но суммы и количество в прежнем сообщении обновляем.
    .onConflictDoUpdate({ target: [notifications.employeeId, notifications.eventKey], set: { params: sql`excluded.params` } });
}

const CLOSED = ":closed:";
export const isClosedNotice = like(notifications.eventKey, `%${CLOSED}%`);

/**
 * Дело уже сделано: оставшиеся уведомления о нём больше никого не должны беспокоить.
 * Ключ освобождается: если то же самое случится снова, придёт новое уведомление.
 */
export const settleNotices = (tx: Db, keyPrefix: string, keep: string[] = []) =>
  tx
    .update(notifications)
    .set({ readAt: sql`coalesce(${notifications.readAt}, now())`, eventKey: sql`${notifications.eventKey} || ${CLOSED} || ${notifications.id}` })
    .where(and(like(notifications.eventKey, `${keyPrefix}%`), not(isClosedNotice), keep.length > 0 ? notInArray(notifications.eventKey, keep) : undefined));

/** Уведомления о том, что длится: о новых случаях сообщает, закончившиеся закрывает. */
export async function syncNotices(tx: Db, keyPrefix: string, notices: (Notice & { key: string })[]) {
  await settleNotices(tx, keyPrefix, notices.map((notice) => notice.key));
  for (const notice of notices) await notify(tx, notice);
}

export const notificationFilter = z.object({ state: z.enum(["all", "unread"]).catch("all"), page });
export const readInput = z.union([
  z.object({ ids: z.array(z.number().int().positive()).min(1).max(100) }),
  /** Всё до этого уведомления включительно: более новые человек ещё не видел. */
  z.object({ upTo: z.number().int().positive() }),
]);

const ownBy = (actor: Actor) => eq(notifications.employeeId, actor.id);

export async function unreadCount(db: Db, actor: Actor) {
  const [row] = await db.select({ value: count() }).from(notifications).where(and(ownBy(actor), isNull(notifications.readAt)));
  return row?.value ?? 0;
}

export async function listNotifications(db: Db, actor: Actor, filter: z.infer<typeof notificationFilter>) {
  const where = and(ownBy(actor), filter.state === "unread" ? isNull(notifications.readAt) : undefined);
  const [items, [total], unread] = await Promise.all([
    db
      .select({ id: notifications.id, type: notifications.type, params: notifications.params, href: notifications.href, readAt: notifications.readAt, createdAt: notifications.createdAt })
      .from(notifications)
      .where(where)
      .orderBy(desc(notifications.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(notifications).where(where),
    unreadCount(db, actor),
  ]);
  return { items, unread, page: filter.page, pages: pageCount(total?.value ?? 0) };
}
export type NotificationRow = Awaited<ReturnType<typeof listNotifications>>["items"][number];

export async function markRead(db: Db, actor: Actor, input: z.infer<typeof readInput>) {
  const which = "ids" in input ? inArray(notifications.id, input.ids) : lte(notifications.id, input.upTo);
  await db.update(notifications).set({ readAt: new Date() }).where(and(ownBy(actor), which, isNull(notifications.readAt)));
  return { unread: await unreadCount(db, actor) };
}
