import { and, eq, sql } from "drizzle-orm";
import type { Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { deliveries, employees, type Order } from "../db/schema";
import { today } from "../dates";
import { fieldError } from "../errors";
import { notify } from "../notifications/service";
import { orderNumber } from "../orders/calc";

/** Блокировка строки не даёт закрыть курьеру доступ, пока ему передают доставку. */
export async function findCourier(tx: Db, courierId: string, field = "courierId") {
  const [courier] = await tx
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .where(and(eq(employees.id, courierId), eq(employees.jobType, "courier"), eq(employees.status, "active")))
    .for("share");
  if (!courier) throw fieldError(field, "courier_unavailable");
  return courier;
}

export async function nextAttempt(tx: Db, orderId: string) {
  const [last] = await tx
    .select({ attempt: sql<number>`coalesce(max(${deliveries.attempt}), 0)`.mapWith(Number) })
    .from(deliveries)
    .where(eq(deliveries.orderId, orderId));
  return (last?.attempt ?? 0) + 1;
}

const assignedTo = (orderId: string) => and(eq(deliveries.orderId, orderId), eq(deliveries.status, "assigned"));

/** Товар у курьера: начинает назначенную доставку или создаёт новую на сегодня. С этого момента адрес не меняется. */
export async function handToCourier(tx: Db, actor: Actor, order: Order, courierId: string, courierNote: string | null) {
  const { address, landmark, latitude, longitude } = order;
  const handed = { courierId, courierNote, address, landmark, latitude, longitude, status: "in_transit" as const, pickedUpAt: new Date() };
  const [planned] = await tx.select({ courierId: deliveries.courierId }).from(deliveries).where(assignedTo(order.id));
  // Ехать будет другой: прежний курьер не должен ждать этот заказ.
  if (planned && planned.courierId !== courierId) await noticeCourier(tx, actor, "delivery_unassigned", order, { courierId: planned.courierId });
  // Товар увезли раньше назначенного дня: доставка должна быть видна уже сегодня.
  const [started] = await tx.update(deliveries).set({ ...handed, plannedOn: sql`least(${deliveries.plannedOn}, ${today()}::date)` }).where(assignedTo(order.id)).returning({ id: deliveries.id });
  if (started) return;
  await tx.insert(deliveries).values({ ...handed, orderId: order.id, attempt: await nextAttempt(tx, order.id), plannedOn: today() });
}

/** Заказ отменён: ехать больше некуда. */
export async function closeAssignment(tx: Db, actor: Actor, order: Order) {
  const [closed] = await tx.update(deliveries).set({ status: "cancelled", finishedAt: new Date() }).where(assignedTo(order.id)).returning();
  if (closed) await noticeCourier(tx, actor, "delivery_unassigned", order, closed);
}

type Trip = { courierId: string; id?: string; plannedOn?: string };

export const noticeCourier = (tx: Db, actor: Actor, type: "delivery_assigned" | "delivery_changed" | "delivery_unassigned", order: { number: number }, trip: Trip) =>
  notify(tx, {
    type,
    employees: [trip.courierId],
    except: actor.id,
    href: type === "delivery_unassigned" || !trip.id ? "/courier" : `/courier/${trip.id}`,
    params: { number: orderNumber(order.number), day: trip.plannedOn },
  });
