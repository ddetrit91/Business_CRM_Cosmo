import { and, asc, desc, eq, gte, inArray, lt, notExists, or, sql } from "drizzle-orm";
import { z } from "zod";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { startOfDay, today } from "../dates";
import type { Db } from "../db/client";
import { clients, deliveries, deliveryPhotos, employees, orderItems, orders } from "../db/schema";
import { notFound } from "../errors";
import { courierCash, orderBalances } from "../finance/ledger";
import { readableBy } from "../orders/access";
import { orderNumber } from "../orders/calc";
import { day, id, isId, toPoint } from "../validation";
import { assertCourier } from "./access";

const DAY = 24 * 60 * 60 * 1000;
const OPEN = ["assigned", "in_transit", "failed"] as const;

/** Через неделю после завершения курьеру больше не нужны телефон и адрес клиента. */
export const contactsHiddenBefore = () => new Date(Date.now() - 7 * DAY);

export const deliveryFilter = z.object({ day: day.catch(() => today()), courier: id.optional().catch(undefined) });

/** Общие поля доставки. До передачи курьеру адрес берётся из заказа, после — тот, с которым он уехал. */
function deliveryRows(db: Db) {
  const balances = orderBalances(db);
  const fixed = <T>(field: "address" | "landmark" | "latitude" | "longitude") =>
    sql<T | null>`case when ${deliveries.status} = 'assigned' then ${orders[field]} else ${deliveries[field]} end`;
  return db
    .select({
      id: deliveries.id,
      status: deliveries.status,
      attempt: deliveries.attempt,
      orderId: orders.id,
      orderNumber: orders.number,
      orderStatus: orders.status,
      orderOwnerId: orders.ownerId,
      courierId: deliveries.courierId,
      courierName: employees.fullName,
      plannedOn: deliveries.plannedOn,
      plannedFrom: deliveries.plannedFrom,
      plannedTo: deliveries.plannedTo,
      note: deliveries.courierNote,
      finishedAt: deliveries.finishedAt,
      failReason: deliveries.failReason,
      failComment: deliveries.failComment,
      clientName: clients.fullName,
      phone: clients.phone,
      address: fixed<string>("address"),
      landmark: fixed<string>("landmark"),
      latitude: fixed<number>("latitude"),
      longitude: fixed<number>("longitude"),
      toCollect: sql<number>`case when ${orders.paymentPlan} = 'cash_on_delivery' and ${inArray(deliveries.status, ["assigned", "in_transit"])} then greatest(coalesce(${balances.charged} - ${balances.received}, 0), 0) else 0 end`.mapWith(Number),
    })
    .from(deliveries)
    .innerJoin(orders, eq(orders.id, deliveries.orderId))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .innerJoin(employees, eq(employees.id, deliveries.courierId))
    .leftJoin(balances, eq(balances.orderId, orders.id))
    .$dynamic();
}
type Row = Awaited<ReturnType<typeof deliveryRows>>[number];

const byTime = [asc(deliveries.plannedOn), sql`${deliveries.plannedFrom} asc nulls last`, asc(deliveries.createdAt)];

/** День доставок: сам план, просроченное, неудачные и заказы, которым курьер ещё не назначен. */
export async function listDeliveries(db: Db, actor: Actor, filter: z.infer<typeof deliveryFilter>) {
  assertOffice(actor);
  const visible = and(readableBy(actor), filter.courier ? eq(deliveries.courierId, filter.courier) : undefined);
  const isToday = filter.day === today();
  const [items, failed, waiting] = await Promise.all([
    deliveryRows(db)
      .where(
        and(
          visible,
          inArray(deliveries.status, ["assigned", "in_transit", "delivered", "returned"]),
          // Незавершённое за прошлые дни переходит на сегодня, иначе о нём забудут.
          // То, что закрыли сегодня, тоже видно сегодня: иначе итог дня был бы неполным.
          or(
            eq(deliveries.plannedOn, filter.day),
            isToday ? and(lt(deliveries.plannedOn, filter.day), or(inArray(deliveries.status, ["assigned", "in_transit"]), gte(deliveries.finishedAt, startOfDay(filter.day)))) : undefined,
          ),
        ),
      )
      .orderBy(...byTime)
      .limit(300),
    deliveryRows(db).where(and(visible, eq(deliveries.status, "failed"))).orderBy(asc(deliveries.finishedAt)).limit(100),
    db
      .select({ id: orders.id, number: orders.number, status: orders.status, clientName: clients.fullName, address: orders.address, ownerId: orders.ownerId })
      .from(orders)
      .innerJoin(clients, eq(clients.id, orders.clientId))
      .where(
        and(
          readableBy(actor),
          inArray(orders.status, ["confirmed", "packing"]),
          notExists(db.select({ one: sql`1` }).from(deliveries).where(and(eq(deliveries.orderId, orders.id), inArray(deliveries.status, OPEN)))),
        ),
      )
      .orderBy(asc(orders.confirmedAt))
      .limit(100),
  ]);
  const canEdit = (ownerId: string) => actor.role === "admin" || ownerId === actor.id;
  const toCard = ({ orderOwnerId, orderNumber: number, latitude, longitude, ...row }: Row) => ({
    ...row,
    orderNumber: orderNumber(number),
    point: toPoint({ latitude, longitude }),
    isOverdue: row.plannedOn < today() && (row.status === "assigned" || row.status === "in_transit"),
    canEdit: canEdit(orderOwnerId),
  });
  return {
    day: filter.day,
    items: items.map(toCard),
    failed: failed.map(toCard),
    waiting: waiting.map(({ number, ownerId, ...row }) => ({ ...row, number: orderNumber(number), canEdit: canEdit(ownerId) })),
  };
}
export type DeliveryDay = Awaited<ReturnType<typeof listDeliveries>>;
export type DeliveryCard = DeliveryDay["items"][number];

/** Только то, что нужно в дороге. Ни цен, ни долгов, ни истории клиента здесь нет. */
function forCourier(row: Row) {
  const isHidden = row.finishedAt !== null && row.finishedAt < contactsHiddenBefore();
  return {
    id: row.id,
    orderNumber: orderNumber(row.orderNumber),
    status: row.status,
    plannedOn: row.plannedOn,
    plannedFrom: row.plannedFrom,
    plannedTo: row.plannedTo,
    finishedAt: row.finishedAt,
    failReason: row.failReason,
    failComment: row.failComment,
    toCollect: row.toCollect,
    clientName: isHidden ? null : row.clientName,
    phone: isHidden ? null : row.phone,
    address: isHidden ? null : row.address,
    landmark: isHidden ? null : row.landmark,
    note: isHidden ? null : row.note,
    point: isHidden ? null : toPoint(row),
  };
}
export type CourierDelivery = ReturnType<typeof forCourier>;

export async function courierDeliveries(db: Db, actor: Actor) {
  assertCourier(actor);
  const own = eq(deliveries.courierId, actor.id);
  const [open, finished, cash] = await Promise.all([
    deliveryRows(db).where(and(own, inArray(deliveries.status, OPEN))).orderBy(...byTime),
    deliveryRows(db)
      .where(and(own, inArray(deliveries.status, ["delivered", "returned"]), gte(deliveries.finishedAt, new Date(Date.now() - 30 * DAY))))
      .orderBy(desc(deliveries.finishedAt))
      .limit(50),
    courierCash(db, [actor.id]),
  ]);
  return { open: open.map(forCourier), finished: finished.map(forCourier), cash: cash.get(actor.id) ?? 0 };
}

export async function getCourierDelivery(db: Db, actor: Actor, deliveryId: string) {
  assertCourier(actor);
  const [row] = isId(deliveryId) ? await deliveryRows(db).where(and(eq(deliveries.id, deliveryId), eq(deliveries.courierId, actor.id))) : [];
  if (!row || row.status === "cancelled") throw notFound();
  const [items, photos] = await Promise.all([
    // Товар уже вернули, а заказ с тех пор могли изменить: новый состав этому курьеру не нужен.
    row.status === "returned" ? [] : db
      .select({ id: orderItems.id, nameRu: orderItems.nameRu, nameUz: orderItems.nameUz, quantity: orderItems.quantity })
      .from(orderItems)
      .where(eq(orderItems.orderId, row.orderId))
      .orderBy(asc(orderItems.position)),
    photosOf(db, [row.id]),
  ]);
  const delivery = forCourier(row);
  return { ...delivery, items, photos: delivery.clientName === null ? [] : photos.map((photo) => photo.id) };
}

export const photosOf = async (db: Db, deliveryIds: string[]) =>
  deliveryIds.length === 0
    ? []
    : db
        .select({ id: deliveryPhotos.id, deliveryId: deliveryPhotos.deliveryId })
        .from(deliveryPhotos)
        .where(inArray(deliveryPhotos.deliveryId, deliveryIds))
        .orderBy(asc(deliveryPhotos.createdAt));

/** Для главной страницы: сколько недоставленных заказов ещё не вернули на склад и сколько доставок опаздывает. */
export async function deliverySummary(db: Db, actor: Actor) {
  assertOffice(actor);
  const [row] = await db
    .select({
      failed: sql<number>`count(*) filter (where ${deliveries.status} = 'failed')`.mapWith(Number),
      late: sql<number>`count(*) filter (where ${deliveries.status} in ('assigned', 'in_transit') and ${deliveries.plannedOn} < ${today()})`.mapWith(Number),
    })
    .from(deliveries)
    .innerJoin(orders, eq(orders.id, deliveries.orderId))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .where(readableBy(actor));
  return row ?? { failed: 0, late: 0 };
}

/** Что числится за каждым курьером: назначенные доставки и заказы, которые он уже забрал. */
export async function courierLoads(db: Db, actor: Actor) {
  assertAdmin(actor);
  const rows = await db
    .select({
      courierId: deliveries.courierId,
      assigned: sql<number>`count(*) filter (where ${deliveries.status} = 'assigned')`.mapWith(Number),
      withGoods: sql<number>`count(*) filter (where ${deliveries.status} in ('in_transit', 'failed'))`.mapWith(Number),
    })
    .from(deliveries)
    .where(inArray(deliveries.status, OPEN))
    .groupBy(deliveries.courierId);
  return new Map(rows.map(({ courierId, ...load }) => [courierId, load]));
}
