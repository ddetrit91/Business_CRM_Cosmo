import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { Db } from "../db/client";
import { products, stockLevels, stockLots, stockMovements, orderItems, orders } from "../db/schema";
import { AppError, notFound } from "../errors";
import { notify, settleNotices } from "../notifications/service";
import { expiredBefore, getSettings } from "../settings/service";

/** Партии товара одной строкой: сколько ещё годно и когда истекает ближайшая. */
export function lotTotals(db: Db, expiredBefore: string | null) {
  const isFresh = expiredBefore
    ? sql`(${stockLots.expiresOn} is null or ${stockLots.expiresOn} >= ${expiredBefore})`
    : sql`true`;
  return db
    .select({
      productId: stockLots.productId,
      fresh: sql<number>`coalesce(sum(${stockLots.remaining}) filter (where ${isFresh}), 0)`.mapWith(Number).as("fresh"),
      nearestExpiry: sql<string | null>`(min(${stockLots.expiresOn}) filter (where ${stockLots.remaining} > 0 and ${isFresh}))::text`.as("nearest_expiry"),
    })
    .from(stockLots)
    .groupBy(stockLots.productId)
    .as("lot_totals");
}

/** Сколько можно продать: годный остаток без обещанного по заказам. */
export const availableQuantity = (fresh: SQLWrapper): SQL<number> =>
  sql<number>`greatest(coalesce(${fresh}, 0) - ${stockLevels.reserved}, 0)`.mapWith(Number) as SQL<number>;

/** Себестоимость товара в пути: по цене, с которой он ушёл. Новые поступления её не меняют. */
export const inTransitCost = sql<number>`(select coalesce(sum(${orderItems.quantity} * ${orderItems.unitCost}), 0) from ${orderItems} inner join ${orders} on ${orders.id} = ${orderItems.orderId} where ${orders.status} = 'shipping' and ${orderItems.productId} = ${stockLevels.productId})`.mapWith(Number);

/** Всегда в порядке id: иначе две операции с теми же товарами могли бы ждать друг друга вечно. */
export const lockLevels = (tx: Db, productIds: string[]) =>
  tx.select().from(stockLevels).where(inArray(stockLevels.productId, productIds)).orderBy(asc(stockLevels.productId)).for("update");

type OnHandMovement = Omit<typeof stockMovements.$inferInsert, "onHandDelta" | "lotId"> & {
  onHandDelta: number;
  lotId: string;
};

/** Единственное место, где меняется количество на складе и в пути: партия, итог и история вместе. */
export async function moveOnHand(tx: Db, movement: OnHandMovement) {
  const { productId, lotId, onHandDelta, reservedDelta = 0, inTransitDelta = 0 } = movement;
  if (onHandDelta !== 0) await tx.update(stockLots).set({ remaining: sql`${stockLots.remaining} + ${onHandDelta}` }).where(eq(stockLots.id, lotId));
  const [level] = await tx
    .update(stockLevels)
    .set({
      onHand: sql`${stockLevels.onHand} + ${onHandDelta}`,
      reserved: sql`${stockLevels.reserved} + ${reservedDelta}`,
      inTransit: sql`${stockLevels.inTransit} + ${inTransitDelta}`,
    })
    .where(eq(stockLevels.productId, productId))
    .returning();
  if (!level) throw notFound();
  await tx.insert(stockMovements).values(movement);
  return level;
}

type Lot = Pick<typeof stockLots.$inferSelect, "id" | "productId" | "lotNumber" | "expiresOn" | "remaining">;

/** Годные партии в том порядке, в котором они уходят: сначала те, у которых срок раньше. Без учёта сроков — по дате прихода. */
export async function freshLots(db: Db, productIds: string[]): Promise<Lot[]> {
  const limit = expiredBefore(await getSettings(db));
  const isFresh = limit ? sql`(${stockLots.expiresOn} is null or ${stockLots.expiresOn} >= ${limit})` : undefined;
  return db
    .select({ id: stockLots.id, productId: stockLots.productId, lotNumber: stockLots.lotNumber, expiresOn: stockLots.expiresOn, remaining: stockLots.remaining })
    .from(stockLots)
    .where(and(inArray(stockLots.productId, productIds), gt(stockLots.remaining, 0), isFresh))
    .orderBy(...(limit ? [sql`${stockLots.expiresOn} asc nulls last`] : []), asc(stockLots.createdAt), asc(stockLots.id));
}

/** Из каких партий взять нужное количество. Может вернуть меньше, если годного не хватает. */
export function pickLots(lots: Lot[], productId: string, quantity: number) {
  let left = quantity;
  return lots.flatMap((lot) => {
    const taken = lot.productId === productId ? Math.min(left, lot.remaining) : 0;
    left -= taken;
    return taken > 0 ? [{ ...lot, quantity: taken }] : [];
  });
}

/** Средняя себестоимость после поступления, округлённая вниз. BigInt: произведение не помещается в обычное число. */
export function averageCost(onHand: number, current: number, received: number, unitCost: number) {
  const total = BigInt(onHand) * BigInt(current) + BigInt(received) * BigInt(unitCost);
  return Number(total / BigInt(onHand + received));
}

type OrderLine = { productId: string; quantity: number; nameRu: string; nameUz: string };
type Basis = { orderId: string; actorId: string };

const notEnough = (line: OrderLine, available: number) =>
  new AppError(409, "not_enough_stock", { values: { product: line, available: Math.max(0, available), quantity: line.quantity } });

/** Приводит резерв заказа к новому составу: недостающее обещает, лишнее отпускает. */
export async function changeReserve(tx: Db, basis: Basis, before: OrderLine[], after: OrderLine[]) {
  const quantityOf = (lines: OrderLine[], productId: string) => lines.find((line) => line.productId === productId)?.quantity ?? 0;
  const productIds = [...new Set([...before, ...after].map((line) => line.productId))];
  const levels = await lockLevels(tx, productIds);
  const lots = await freshLots(tx, productIds);
  for (const { productId, reserved } of levels) {
    const delta = quantityOf(after, productId) - quantityOf(before, productId);
    if (delta === 0) continue;
    const fresh = lots.filter((lot) => lot.productId === productId).reduce((sum, lot) => sum + lot.remaining, 0);
    const line = after.find((item) => item.productId === productId);
    if (delta > 0 && line && delta > fresh - reserved) throw notEnough(line, fresh - reserved + quantityOf(before, productId));
    await tx.update(stockLevels).set({ reserved: reserved + delta }).where(eq(stockLevels.productId, productId));
    await tx.insert(stockMovements).values({ ...basis, productId, type: delta > 0 ? "reserve" : "release", reservedDelta: delta });
  }
  await syncStockAlerts(tx, productIds);
}

/** Выдаёт обещанный товар курьеру по партиям: он уходит со склада и считается в пути. Возвращает себестоимость каждого товара на этот момент. */
export async function shipReserved(tx: Db, basis: Basis, lines: OrderLine[]) {
  const productIds = lines.map((line) => line.productId);
  await lockLevels(tx, productIds);
  const lots = await freshLots(tx, productIds);
  for (const line of lines) {
    const picked = pickLots(lots, line.productId, line.quantity);
    const total = picked.reduce((sum, lot) => sum + lot.quantity, 0);
    if (total < line.quantity) throw notEnough(line, total);
    for (const lot of picked) {
      await moveOnHand(tx, { ...basis, type: "shipment", productId: line.productId, lotId: lot.id, onHandDelta: -lot.quantity, reservedDelta: -lot.quantity, inTransitDelta: lot.quantity });
    }
  }
  const costs = await tx.select({ id: products.id, averageCost: products.averageCost }).from(products).where(inArray(products.id, productIds));
  return new Map(costs.map((row) => [row.id, row.averageCost]));
}

/** Клиент получил заказ: товар в пути становится проданным и больше не числится за компанией. */
export async function sellShipped(tx: Db, basis: Basis, productIds: string[]) {
  await lockLevels(tx, productIds);
  for (const { productId, lotId, quantity } of await outsideLots(tx, basis.orderId)) {
    await moveOnHand(tx, { ...basis, type: "sale", productId, lotId, onHandDelta: 0, inTransitDelta: -quantity });
  }
}

/** Сколько товара заказа ещё не вернулось и из каких партий он ушёл. Первой идёт партия, срок которой истекает раньше: продать старый товар как свежий нельзя. */
const outsideLots = (tx: Db, orderId: string) =>
  tx
    .select({ productId: stockMovements.productId, lotId: sql<string>`${stockMovements.lotId}`, quantity: sql<number>`-sum(${stockMovements.onHandDelta})`.mapWith(Number) })
    .from(stockMovements)
    .innerJoin(stockLots, eq(stockLots.id, stockMovements.lotId))
    .where(and(eq(stockMovements.orderId, orderId), inArray(stockMovements.type, ["shipment", "delivery_return", "customer_return"])))
    .groupBy(stockMovements.productId, stockMovements.lotId, stockLots.id)
    .having(sql`sum(${stockMovements.onHandDelta}) < 0`)
    .orderBy(asc(stockMovements.productId), sql`${stockLots.expiresOn} asc nulls last`, asc(stockLots.createdAt), asc(stockLots.id));

/** Себестоимость после того, как товар вернулся по той цене, по которой ушёл. */
async function returnAtCost(tx: Db, productId: string, onHand: number, quantity: number, unitCost: number | null) {
  const [product] = await tx.select({ averageCost: products.averageCost }).from(products).where(eq(products.id, productId));
  const current = product!.averageCost;
  const cost = averageCost(onHand, current, quantity, unitCost ?? current);
  if (cost !== current) await tx.update(products).set({ averageCost: cost }).where(eq(products.id, productId));
}

type SoldBack = { productId: string; good: number; damaged: number; unitCost: number | null };

/** Товар вернул клиент. Пригодный снова продаётся, повреждённый приходит и сразу списывается: видны обе записи. */
export async function takeBackSold(tx: Db, basis: Basis & { returnId: string }, lines: SoldBack[]) {
  const accepted = lines.filter((line) => line.good + line.damaged > 0);
  const levels = new Map((await lockLevels(tx, accepted.map((line) => line.productId))).map((row) => [row.productId, row.onHand]));
  const outside = await outsideLots(tx, basis.orderId);
  for (const { productId, good, damaged, unitCost } of accepted) {
    if (good > 0) await returnAtCost(tx, productId, levels.get(productId) ?? 0, good, unitCost);
    const left = { good, damaged };
    for (const lot of outside.filter((row) => row.productId === productId)) {
      let room = lot.quantity;
      for (const state of ["good", "damaged"] as const) {
        const quantity = Math.min(room, left[state]);
        if (quantity === 0) continue;
        await moveOnHand(tx, { ...basis, type: "customer_return", productId, lotId: lot.lotId, onHandDelta: quantity });
        if (state === "damaged") await moveOnHand(tx, { ...basis, type: "write_off", reason: "damaged", productId, lotId: lot.lotId, onHandDelta: -quantity });
        left[state] -= quantity;
        room -= quantity;
      }
    }
    // Вернуть больше, чем ушло со склада, нельзя: лучше отменить всё, чем разойтись с историей.
    if (left.good + left.damaged > 0) throw new AppError(409, "stock_changed");
  }
  await syncStockAlerts(tx, accepted.map((line) => line.productId));
}

/**
 * Сообщает администраторам, когда товара стало мало или он закончился, и закрывает сообщение,
 * когда его снова достаточно. О товаре, которого никогда не было на складе, не сообщает.
 */
export async function syncStockAlerts(tx: Db, productIds?: string[]) {
  if (productIds?.length === 0) return;
  const lots = lotTotals(tx, expiredBefore(await getSettings(tx)));
  const available = availableQuantity(lots.fresh);
  const next = sql<"low" | "out" | null>`case when ${products.status} <> 'active' or ${lots.productId} is null then null when ${available} = 0 then 'out' when ${available} <= ${products.minStock} then 'low' end`;
  const rows = await tx
    .select({ id: products.id, nameRu: products.nameRu, nameUz: products.nameUz, next, available })
    .from(stockLevels)
    .innerJoin(products, eq(products.id, stockLevels.productId))
    .leftJoin(lots, eq(lots.productId, products.id))
    .where(and(sql`${stockLevels.alert}::text is distinct from ${next}`, productIds ? inArray(products.id, productIds) : undefined))
    .orderBy(asc(products.id));
  for (const { id, nameRu, nameUz, next: alert, available: left } of rows) {
    await tx.update(stockLevels).set({ alert }).where(eq(stockLevels.productId, id));
    await settleNotices(tx, `stock:${id}:`);
    if (!alert) continue;
    await notify(tx, { type: alert === "out" ? "stock_out" : "stock_low", key: `stock:${id}:${randomUUID()}`, admins: true, href: `/inventory/${id}`, params: { product: { nameRu, nameUz }, quantity: left } });
  }
}

/**
 * Недоставленный товар снова доступен: он возвращается в те же партии, из которых ушёл.
 * Средняя себестоимость пересчитывается: товар приходит по той цене, по которой ушёл.
 * Если заказ повезут ещё раз, товар резервируется второй записью.
 */
export async function takeBackShipped(tx: Db, basis: Basis, lines: { productId: string; quantity: number; unitCost: number | null }[], keepForOrder: boolean) {
  const productIds = lines.map((line) => line.productId);
  const levels = new Map((await lockLevels(tx, productIds)).map((row) => [row.productId, row.onHand]));
  for (const { productId, lotId, quantity } of await outsideLots(tx, basis.orderId)) {
    await returnAtCost(tx, productId, levels.get(productId) ?? 0, quantity, lines.find((line) => line.productId === productId)?.unitCost ?? null);
    const level = await moveOnHand(tx, { ...basis, type: "delivery_return", productId, lotId, onHandDelta: quantity, inTransitDelta: -quantity });
    levels.set(productId, level.onHand);
  }
  if (keepForOrder) {
    // Срок здесь не проверяется: просроченный товар тоже нужно принять. Отправить его второй раз не даст выдача курьеру.
    for (const { productId, quantity } of lines) {
      await tx.update(stockLevels).set({ reserved: sql`${stockLevels.reserved} + ${quantity}` }).where(eq(stockLevels.productId, productId));
      await tx.insert(stockMovements).values({ ...basis, productId, type: "reserve", reservedDelta: quantity });
    }
  }
  await syncStockAlerts(tx, productIds);
}
