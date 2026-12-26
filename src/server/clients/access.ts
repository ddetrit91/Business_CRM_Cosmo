import { and, eq } from "drizzle-orm";
import type { Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { clients } from "../db/schema";
import { notFound } from "../errors";
import { isId } from "../validation";

/** Условие владения добавляется в сам запрос: чужой клиент для менеджера не существует. */
export const visibleTo = (actor: Actor) => (actor.role === "admin" ? undefined : eq(clients.ownerId, actor.id));

export async function findVisibleClient(db: Db, actor: Actor, clientId: string) {
  const [client] = isId(clientId) ? await db.select().from(clients).where(and(eq(clients.id, clientId), visibleTo(actor))) : [];
  if (!client) throw notFound();
  return client;
}

/** Клиент блокируется раньше его заказов и остатков: так операции не ждут друг друга по кругу. */
export async function lockClient(tx: Db, actor: Actor, clientId: string) {
  const [client] = isId(clientId)
    ? await tx.select().from(clients).where(and(eq(clients.id, clientId), visibleTo(actor))).for("update")
    : [];
  if (!client) throw notFound();
  return client;
}
