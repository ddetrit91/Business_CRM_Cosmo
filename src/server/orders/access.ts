import { and, eq, or } from "drizzle-orm";
import type { Actor } from "../auth/actor";
import { lockClient } from "../clients/access";
import type { Db } from "../db/client";
import { clients, orderEvents, orders, type Order } from "../db/schema";
import { AppError, notFound } from "../errors";
import { isId } from "../validation";

/** Изменять заказ может ответственный и администратор. */
const editableBy = (actor: Actor) => (actor.role === "admin" ? undefined : eq(orders.ownerId, actor.id));

/** Читать — ещё и тот, кто сейчас ведёт клиента. Запрос должен включать таблицу клиентов. */
export const readableBy = (actor: Actor) =>
  actor.role === "admin" ? undefined : or(eq(orders.ownerId, actor.id), eq(clients.ownerId, actor.id));

/**
 * Блокирует клиента, затем заказ. Порядок везде один: клиент, заказ, остатки.
 * Иначе две операции могли бы ждать друг друга.
 */
export async function lockOrder(tx: Db, actor: Actor, orderId: string, version?: number) {
  const where = and(eq(orders.id, orderId), editableBy(actor));
  const [found] = isId(orderId) ? await tx.select({ clientId: orders.clientId }).from(orders).where(where) : [];
  if (!found) throw notFound();
  // Клиента мог получить другой менеджер, а заказ остаться у прежнего, поэтому права проверяет сам заказ.
  const client = await lockClient(tx, { ...actor, role: "admin" }, found.clientId);
  const [order] = await tx.select().from(orders).where(where).for("update");
  if (!order) throw notFound();
  if (version !== undefined && order.version !== version) throw new AppError(409, "order_changed");
  return { order, client };
}

export function assertStatus(order: Order, ...allowed: Order["status"][]) {
  if (!allowed.includes(order.status)) throw new AppError(409, "order_status");
}

type EventType = (typeof orderEvents.$inferInsert)["type"];
export const addEvent = (tx: Db, actor: Actor, orderId: string, type: EventType, data: Record<string, unknown> = {}, comment: string | null = null) =>
  tx.insert(orderEvents).values({ orderId, type, data, comment, actorId: actor.id });
