import { and, asc, count, desc, eq, gt, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit, type AuditAction } from "../audit/service";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { addDays, today } from "../dates";
import type { Db } from "../db/client";
import { alphabetical, PAGE_SIZE, pageCount } from "../db/query";
import { employees, orders, products, stockLots, stockMovements, stockReceiptItems, stockReceipts } from "../db/schema";
import { AppError, fieldError, notFound, type ErrorCode } from "../errors";
import { once } from "../idempotency";
import { orderNumber } from "../orders/calc";
import { expiredBefore, getSettings } from "../settings/service";
import { count as countInput, day, id, isId, money, optionalDay, optionalText, page, quantity, text } from "../validation";
import { averageCost, lockLevels, moveOnHand, syncStockAlerts } from "./levels";

export const receiptInput = z.object({
  receivedOn: day,
  comment: optionalText(500).default(null),
  items: z
    .array(
      z.object({
        productId: id,
        quantity,
        unitCost: money,
        expiresOn: optionalDay.default(null),
        lotNumber: optionalText(60).default(null),
      }),
      "required",
    )
    .min(1, "receipt_empty")
    .max(200, "too_big"),
});

export const writeOffInput = z
  .object({
    lotId: id,
    quantity,
    reason: z.enum(["damaged", "expired", "lost", "other"], "required"),
    comment: optionalText(500).default(null),
  })
  .refine((input) => input.reason !== "other" || input.comment, { path: ["comment"], message: "required" });

export const adjustmentInput = z.object({
  lotId: id,
  /** Остаток, который человек видел на экране. Если он устарел, исправлять нельзя. */
  expected: countInput,
  actual: countInput,
  comment: text(3, 500),
});

export const receiptNumber = (number: number) => `RCV-${String(number).padStart(6, "0")}`;

export async function createReceipt(db: Db, actor: Actor, key: string, input: z.infer<typeof receiptInput>) {
  assertAdmin(actor);
  if (input.receivedOn > today()) throw fieldError("receivedOn", "date_future");

  return once(db, actor, key, ["receipt", input], async (tx) => {
    const productIds = [...new Set(input.items.map((item) => item.productId))];
    const levels = new Map((await lockLevels(tx, productIds)).map((level) => [level.productId, level.onHand]));
    const known = new Map((await tx.select().from(products).where(inArray(products.id, productIds))).map((row) => [row.id, row]));
    const { expiryTracking } = await getSettings(tx);

    const errors: Record<string, ErrorCode> = {};
    const items = input.items.map((item, index) => {
      const product = known.get(item.productId);
      if (product?.status !== "active") errors[`items.${index}.productId`] = "product_unavailable";
      const needsExpiry = expiryTracking && product?.tracksExpiry;
      if (needsExpiry && !item.expiresOn) errors[`items.${index}.expiresOn`] = "required";
      if (needsExpiry && item.expiresOn && item.expiresOn < today()) errors[`items.${index}.expiresOn`] = "expires_past";
      return { ...item, expiresOn: needsExpiry ? item.expiresOn : null };
    });
    if (Object.keys(errors).length > 0) throw new AppError(400, "invalid_data", { fields: errors });

    const [receipt] = await tx
      .insert(stockReceipts)
      .values({ receivedOn: input.receivedOn, comment: input.comment, actorId: actor.id })
      .returning();
    const costs = new Map(productIds.map((productId) => [productId, known.get(productId)?.averageCost ?? 0]));
    for (const item of items) {
      const { productId, expiresOn, lotNumber } = item;
      const [line] = await tx.insert(stockReceiptItems).values({ ...item, receiptId: receipt!.id }).returning();
      const [lot] = await tx.insert(stockLots).values({ productId, receiptItemId: line!.id, expiresOn, lotNumber, remaining: 0 }).returning();
      costs.set(productId, averageCost(levels.get(productId) ?? 0, costs.get(productId) ?? 0, item.quantity, item.unitCost));
      const level = await moveOnHand(tx, {
        type: "receipt",
        productId,
        lotId: lot!.id,
        onHandDelta: item.quantity,
        receiptId: receipt!.id,
        actorId: actor.id,
      });
      levels.set(productId, level.onHand);
    }
    for (const [productId, cost] of costs) {
      await tx.update(products).set({ averageCost: cost }).where(eq(products.id, productId));
    }
    await syncStockAlerts(tx, productIds);
    return { id: receipt!.id, number: receiptNumber(receipt!.number) };
  });
}

/** Блокирует партию и проверяет, что убрать из неё столько можно, не задев обещанное по заказам. */
async function lockLot(tx: Db, lotId: string) {
  const [found] = await tx.select({ productId: stockLots.productId }).from(stockLots).where(eq(stockLots.id, lotId));
  if (!found) throw notFound();
  const [level] = await lockLevels(tx, [found.productId]);
  const lots = await tx.select().from(stockLots).where(eq(stockLots.productId, found.productId));
  const lot = lots.find((row) => row.id === lotId);
  const [product] = await tx.select().from(products).where(eq(products.id, found.productId));
  if (!lot || !level || !product) throw notFound();

  const limit = expiredBefore(await getSettings(tx));
  const isExpired = (expiresOn: string | null) => limit !== null && expiresOn !== null && expiresOn < limit;
  const fresh = lots.filter((row) => !isExpired(row.expiresOn)).reduce((sum, row) => sum + row.remaining, 0);
  // Просроченное продать нельзя, поэтому обещанному по заказам оно не помогает.
  const free = isExpired(lot.expiresOn) ? level.onHand - level.reserved : fresh - level.reserved;

  function assertRemovable(amount: number, field: string) {
    if (amount > lot!.remaining) throw fieldError(field, "not_enough_in_lot", 409, { available: lot!.remaining });
    if (amount > free) throw fieldError(field, "stock_reserved", 409, { available: Math.max(0, free) });
  }
  return { lot, product, assertRemovable };
}

export async function writeOff(db: Db, actor: Actor, key: string, input: z.infer<typeof writeOffInput>) {
  assertAdmin(actor);
  return once(db, actor, key, ["write_off", input], async (tx) => {
    const { lot, product, assertRemovable } = await lockLot(tx, input.lotId);
    assertRemovable(input.quantity, "quantity");
    const level = await moveOnHand(tx, {
      type: "write_off",
      productId: product.id,
      lotId: lot.id,
      onHandDelta: -input.quantity,
      reason: input.reason,
      comment: input.comment,
      actorId: actor.id,
    });
    await syncStockAlerts(tx, [product.id]);
    await auditStock(tx, actor, "stock_written_off", product, { quantity: input.quantity, reason: input.reason, comment: input.comment });
    return { onHand: level.onHand };
  });
}

export async function adjustLot(db: Db, actor: Actor, key: string, input: z.infer<typeof adjustmentInput>) {
  assertAdmin(actor);
  const delta = input.actual - input.expected;
  if (delta === 0) throw fieldError("actual", "adjustment_same");
  return once(db, actor, key, ["adjustment", input], async (tx) => {
    const { lot, product, assertRemovable } = await lockLot(tx, input.lotId);
    if (lot.remaining !== input.expected) throw new AppError(409, "stock_changed");
    if (delta < 0) assertRemovable(-delta, "actual");
    const level = await moveOnHand(tx, {
      type: "adjustment",
      productId: product.id,
      lotId: lot.id,
      onHandDelta: delta,
      comment: input.comment,
      actorId: actor.id,
    });
    await syncStockAlerts(tx, [product.id]);
    await auditStock(tx, actor, "stock_adjusted", product, { onHandDelta: delta, comment: input.comment });
    return { onHand: level.onHand };
  });
}

const auditStock = (tx: Db, actor: Actor, action: AuditAction, product: { id: string; nameRu: string }, after: Record<string, unknown>) =>
  writeAudit(tx, {
    actorId: actor.id,
    action,
    entityType: "product",
    entityId: product.id,
    entityName: product.nameRu,
    after: Object.fromEntries(Object.entries(after).filter(([, value]) => value !== null)),
    ip: actor.ip,
  });

export const lotFilter = z.object({
  product: id.optional().catch(undefined),
  state: z.enum(["all", "expired", "expiring", "attention"]).catch("all"),
  /** Вместе с опустевшими: ошибочно списанную партию иначе не исправить. */
  empty: z.literal("1").optional().catch(undefined),
});

/** Партии товара. Закупочную цену видит только администратор. */
export async function listLots(db: Db, actor: Actor, filter: z.infer<typeof lotFilter>) {
  assertOffice(actor);
  const settings = await getSettings(db);
  const limit = expiredBefore(settings);
  if (!limit && filter.state !== "all") return [];
  const soon = limit && addDays(limit, settings.expiryWarningDays);
  const byState = {
    all: undefined,
    expired: limit ? lt(stockLots.expiresOn, limit) : undefined,
    expiring: limit && soon ? and(gte(stockLots.expiresOn, limit), sql`${stockLots.expiresOn} <= ${soon}`) : undefined,
    attention: soon ? sql`${stockLots.expiresOn} <= ${soon}` : undefined,
  };
  const rows = await db
    .select({
      id: stockLots.id,
      productId: stockLots.productId,
      sku: products.sku,
      nameRu: products.nameRu,
      nameUz: products.nameUz,
      lotNumber: stockLots.lotNumber,
      expiresOn: stockLots.expiresOn,
      remaining: stockLots.remaining,
      receivedOn: stockReceipts.receivedOn,
      receiptNumber: stockReceipts.number,
      ...(actor.role === "admin" && { unitCost: stockReceiptItems.unitCost }),
    })
    .from(stockLots)
    .innerJoin(products, eq(products.id, stockLots.productId))
    .innerJoin(stockReceiptItems, eq(stockReceiptItems.id, stockLots.receiptItemId))
    .innerJoin(stockReceipts, eq(stockReceipts.id, stockReceiptItems.receiptId))
    .where(and(filter.product && filter.empty ? undefined : gt(stockLots.remaining, 0), filter.product ? eq(stockLots.productId, filter.product) : undefined, byState[filter.state]))
    .orderBy(...(limit ? [sql`${stockLots.expiresOn} asc nulls last`] : []), asc(stockReceipts.number), alphabetical(products.nameRu));

  return rows.map((row) => ({
    ...row,
    receiptNumber: receiptNumber(row.receiptNumber),
    expiresOn: limit ? row.expiresOn : null,
    state: lotState(limit ? row.expiresOn : null, limit, soon),
  }));
}
export type LotView = Awaited<ReturnType<typeof listLots>>[number];

function lotState(expiresOn: string | null, limit: string | null, soon: string | null) {
  if (!expiresOn || !limit || !soon) return "fresh" as const;
  if (expiresOn < limit) return "expired" as const;
  return expiresOn <= soon ? ("expiring" as const) : ("fresh" as const);
}

export const movementFilter = z.object({ page });

const movementColumns = {
  id: stockMovements.id,
  type: stockMovements.type,
  onHandDelta: stockMovements.onHandDelta,
  reservedDelta: stockMovements.reservedDelta,
  inTransitDelta: stockMovements.inTransitDelta,
  reason: stockMovements.reason,
  comment: stockMovements.comment,
  createdAt: stockMovements.createdAt,
  actorName: employees.fullName,
  receiptNumber: stockReceipts.number,
  orderNumber: orders.number,
  lotNumber: stockLots.lotNumber,
};
const withNumber = <T extends { receiptNumber: number | null; orderNumber: number | null }>(row: T) => ({
  ...row,
  orderNumber: row.orderNumber === null ? null : orderNumber(row.orderNumber),
  receiptNumber: row.receiptNumber === null ? null : receiptNumber(row.receiptNumber),
});

export async function listMovements(db: Db, actor: Actor, productId: string, filter: z.infer<typeof movementFilter>) {
  assertOffice(actor);
  if (!isId(productId)) throw notFound();
  const where = eq(stockMovements.productId, productId);
  const [items, [total]] = await Promise.all([
    db
      .select({
        ...movementColumns,
        // Номер чужого заказа менеджеру не показываем.
        orderNumber: sql<number | null>`case when ${actor.role === "admin"}::boolean or ${orders.ownerId} = ${actor.id} then ${orders.number} end`,
      })
      .from(stockMovements)
      .innerJoin(employees, eq(employees.id, stockMovements.actorId))
      .leftJoin(stockReceipts, eq(stockReceipts.id, stockMovements.receiptId))
      .leftJoin(orders, eq(orders.id, stockMovements.orderId))
      .leftJoin(stockLots, eq(stockLots.id, stockMovements.lotId))
      .where(where)
      .orderBy(desc(stockMovements.createdAt), desc(stockMovements.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(stockMovements).where(where),
  ]);
  return { items: items.map(withNumber), page: filter.page, pages: pageCount(total?.value ?? 0) };
}

/** Списания и корректировки всех товаров. */
export async function listWriteOffs(db: Db, actor: Actor, filter: z.infer<typeof movementFilter>) {
  assertAdmin(actor);
  const where = inArray(stockMovements.type, ["write_off", "adjustment"]);
  const [items, [total]] = await Promise.all([
    db
      .select({ ...movementColumns, productId: products.id, sku: products.sku, nameRu: products.nameRu, nameUz: products.nameUz })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .innerJoin(employees, eq(employees.id, stockMovements.actorId))
      .leftJoin(stockReceipts, eq(stockReceipts.id, stockMovements.receiptId))
      .leftJoin(orders, eq(orders.id, stockMovements.orderId))
      .leftJoin(stockLots, eq(stockLots.id, stockMovements.lotId))
      .where(where)
      .orderBy(desc(stockMovements.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(stockMovements).where(where),
  ]);
  return { items: items.map(withNumber), page: filter.page, pages: pageCount(total?.value ?? 0) };
}

export async function listReceipts(db: Db, actor: Actor, filter: z.infer<typeof movementFilter>) {
  assertAdmin(actor);
  const [receipts, [total]] = await Promise.all([
    db
      .select({
        id: stockReceipts.id,
        number: stockReceipts.number,
        receivedOn: stockReceipts.receivedOn,
        comment: stockReceipts.comment,
        actorName: employees.fullName,
      })
      .from(stockReceipts)
      .innerJoin(employees, eq(employees.id, stockReceipts.actorId))
      .orderBy(desc(stockReceipts.number))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(stockReceipts),
  ]);
  const lines =
    receipts.length === 0
      ? []
      : await db
          .select({
            id: stockReceiptItems.id,
            receiptId: stockReceiptItems.receiptId,
            sku: products.sku,
            nameRu: products.nameRu,
            nameUz: products.nameUz,
            quantity: stockReceiptItems.quantity,
            unitCost: stockReceiptItems.unitCost,
            expiresOn: stockReceiptItems.expiresOn,
            lotNumber: stockReceiptItems.lotNumber,
          })
          .from(stockReceiptItems)
          .innerJoin(products, eq(products.id, stockReceiptItems.productId))
          .where(inArray(stockReceiptItems.receiptId, receipts.map((receipt) => receipt.id)))
          .orderBy(alphabetical(products.nameRu));
  const items = receipts.map((receipt) => {
    const own = lines.filter((line) => line.receiptId === receipt.id);
    return {
      ...receipt,
      number: receiptNumber(receipt.number),
      lines: own,
      quantity: own.reduce((sum, line) => sum + line.quantity, 0),
      total: own.reduce((sum, line) => sum + line.quantity * line.unitCost, 0),
    };
  });
  return { items, page: filter.page, pages: pageCount(total?.value ?? 0) };
}
