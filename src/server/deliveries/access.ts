import { and, eq, type SQL } from "drizzle-orm";
import { assertOffice, type Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { deliveries, orders } from "../db/schema";
import { AppError, forbidden, notFound } from "../errors";
import { lockOrder } from "../orders/access";
import { isId } from "../validation";

export const isCourier = (actor: Actor) => actor.role === "employee" && actor.jobType === "courier";

export function assertCourier(actor: Actor) {
  if (!isCourier(actor)) throw forbidden();
}

/** Результат доставки отмечает тот, кто её вёз, или администратор. */
export function assertCanFinish(actor: Actor) {
  if (actor.role !== "admin" && !isCourier(actor)) throw forbidden();
}

type Status = (typeof deliveries.$inferSelect)["status"];

/**
 * Находит доставку среди своих: у курьера — назначенные ему, у менеджера — по его заказам.
 * Затем блокирует клиента и заказ в общем порядке и перечитывает доставку.
 */
export async function lockDelivery(tx: Db, actor: Actor, deliveryId: string, ...allowed: Status[]) {
  if (!isCourier(actor)) assertOffice(actor);
  const own: SQL | undefined = actor.role === "admin" ? undefined : isCourier(actor) ? eq(deliveries.courierId, actor.id) : eq(orders.ownerId, actor.id);
  const read = async () => {
    const [row] = await tx
      .select({ delivery: deliveries })
      .from(deliveries)
      .innerJoin(orders, eq(orders.id, deliveries.orderId))
      .where(and(eq(deliveries.id, deliveryId), own));
    if (!row) throw notFound();
    return row.delivery;
  };
  if (!isId(deliveryId)) throw notFound();
  const { orderId } = await read();
  // Право на доставку уже проверено, а сам заказ курьеру не принадлежит.
  const { order, client } = await lockOrder(tx, { ...actor, role: "admin" }, orderId);
  const delivery = await read(); // пока ждали, доставку могли передать другому курьеру
  if (!allowed.includes(delivery.status)) throw new AppError(409, "delivery_status");
  return { delivery, order, client };
}
