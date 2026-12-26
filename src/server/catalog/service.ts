import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { changes, writeAudit } from "../audit/service";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { alphabetical, contains, PAGE_SIZE, pageCount } from "../db/query";
import { categories, employees, priceHistory, productImages, products, stockLevels, stockMovements, type Product } from "../db/schema";
import { AppError, fieldError, isUniqueViolation, notFound } from "../errors";
import { expiredBefore, getSettings } from "../settings/service";
import { availableQuantity, lockLevels, lotTotals, syncStockAlerts, inTransitCost } from "../stock/levels";
import { count as countInput, id, isId, money, optionalText, page, search, text } from "../validation";

export const categoryInput = z.object({ nameRu: text(2, 80), nameUz: text(2, 80) });

const fields = {
  sku: z.string("required").trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{1,31}$/, "sku_format"),
  nameRu: text(2, 160),
  nameUz: text(2, 160),
  description: optionalText(2000),
  categoryId: id,
  salePrice: money,
  minStock: countInput,
  tracksExpiry: z.boolean("invalid_value"),
};
export const createProductInput = z.object({ ...fields, description: fields.description.default(null) });
export const updateProductInput = z.object({ ...fields, status: z.enum(["active", "archived"], "invalid_value") }).partial();

export const productFilter = z.object({
  q: search.default(""),
  category: id.optional().catch(undefined),
  state: z.enum(["active", "low", "archived"]).catch("active"),
  page,
});

export const listCategories = (db: Db, actor: Actor) => {
  assertOffice(actor);
  return db
    .select({ id: categories.id, nameRu: categories.nameRu, nameUz: categories.nameUz })
    .from(categories)
    .orderBy(alphabetical(categories.nameRu));
};

const categoryTaken = (error: unknown) => {
  throw isUniqueViolation(error) ? fieldError("nameRu", "category_taken", 409) : error;
};

export async function createCategory(db: Db, actor: Actor, input: z.infer<typeof categoryInput>) {
  assertAdmin(actor);
  const [created] = await db.insert(categories).values(input).returning().catch(categoryTaken);
  return created!;
}

export async function updateCategory(db: Db, actor: Actor, categoryId: string, input: z.infer<typeof categoryInput>) {
  assertAdmin(actor);
  if (!isId(categoryId)) throw notFound();
  const [updated] = await db.update(categories).set(input).where(eq(categories.id, categoryId)).returning().catch(categoryTaken);
  if (!updated) throw notFound();
  return updated;
}

/** Товар вместе с остатком. Себестоимость менеджеру не выбирается даже из базы. */
async function productQuery(db: Db, actor: Actor) {
  const settings = await getSettings(db);
  const lots = lotTotals(db, expiredBefore(settings));
  const available = availableQuantity(lots.fresh);
  const query = db
    .select({
      id: products.id,
      sku: products.sku,
      nameRu: products.nameRu,
      nameUz: products.nameUz,
      description: products.description,
      categoryId: products.categoryId,
      categoryRu: categories.nameRu,
      categoryUz: categories.nameUz,
      salePrice: products.salePrice,
      minStock: products.minStock,
      tracksExpiry: products.tracksExpiry,
      status: products.status,
      onHand: stockLevels.onHand,
      reserved: stockLevels.reserved,
      inTransit: stockLevels.inTransit,
      available: available.as("available"),
      expired: sql<number>`${stockLevels.onHand} - coalesce(${lots.fresh}, 0)`.mapWith(Number).as("expired"),
      nearestExpiry: settings.expiryTracking ? lots.nearestExpiry : sql<string | null>`null`.as("no_expiry"),
      mainImageId: productImages.id,
      ...(actor.role === "admin" && { averageCost: products.averageCost, inTransitCost: inTransitCost.as("in_transit_cost") }),
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .innerJoin(stockLevels, eq(stockLevels.productId, products.id))
    .leftJoin(lots, eq(lots.productId, products.id))
    .leftJoin(productImages, and(eq(productImages.productId, products.id), eq(productImages.isMain, true)))
    .$dynamic();
  const isLow = and(eq(products.status, "active"), sql`${available} <= ${products.minStock}`);
  return { query, lots, isLow, settings };
}

export async function listProducts(db: Db, actor: Actor, filter: z.infer<typeof productFilter>, size = PAGE_SIZE) {
  assertOffice(actor);
  const { query, lots, isLow } = await productQuery(db, actor);
  const where = and(
    filter.q ? contains([products.sku, products.nameRu, products.nameUz], filter.q) : undefined,
    filter.category ? eq(products.categoryId, filter.category) : undefined,
    filter.state === "low" ? isLow : eq(products.status, filter.state),
  );
  const [items, [total]] = await Promise.all([
    query
      .where(where)
      .orderBy(alphabetical(products.nameRu), asc(products.id))
      .limit(size)
      .offset((filter.page - 1) * size),
    db
      .select({ value: count() })
      .from(products)
      .innerJoin(stockLevels, eq(stockLevels.productId, products.id))
      .leftJoin(lots, eq(lots.productId, products.id))
      .where(where),
  ]);
  const value = total?.value ?? 0;
  return { items, total: value, page: filter.page, pages: pageCount(value, size) };
}
export type ProductView = Awaited<ReturnType<typeof listProducts>>["items"][number];

export async function getProduct(db: Db, actor: Actor, productId: string) {
  assertOffice(actor);
  if (!isId(productId)) throw notFound();
  const { query, settings } = await productQuery(db, actor);
  const [[product], [moved], images, prices] = await Promise.all([
    query.where(eq(products.id, productId)),
    // Сколько сейчас у клиентов: продано без возвращённого.
    db
      .select({ sold: sql<number>`coalesce(-sum(case ${stockMovements.type} when 'sale' then ${stockMovements.inTransitDelta} when 'customer_return' then ${stockMovements.onHandDelta} end), 0)`.mapWith(Number) })
      .from(stockMovements)
      .where(eq(stockMovements.productId, productId)),
    db
      .select({ id: productImages.id, isMain: productImages.isMain })
      .from(productImages)
      .where(eq(productImages.productId, productId))
      .orderBy(desc(productImages.isMain), asc(productImages.createdAt)),
    db
      .select({
        id: priceHistory.id,
        oldPrice: priceHistory.oldPrice,
        newPrice: priceHistory.newPrice,
        createdAt: priceHistory.createdAt,
        actorName: employees.fullName,
      })
      .from(priceHistory)
      .innerJoin(employees, eq(employees.id, priceHistory.actorId))
      .where(eq(priceHistory.productId, productId))
      .orderBy(desc(priceHistory.createdAt))
      .limit(20),
  ]);
  if (!product) throw notFound();
  return { ...product, sold: moved?.sold ?? 0, images, prices, expiryTracking: settings.expiryTracking };
}

async function assertCategory(db: Db, categoryId: string) {
  const [found] = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId));
  if (!found) throw fieldError("categoryId", "required");
}

export async function createProduct(db: Db, actor: Actor, input: z.infer<typeof createProductInput>) {
  assertAdmin(actor);
  return db.transaction(async (tx) => {
    await assertCategory(tx, input.categoryId);
    const [created] = await tx.insert(products).values(input).onConflictDoNothing({ target: products.sku }).returning();
    if (!created) throw fieldError("sku", "sku_taken", 409);
    await tx.insert(stockLevels).values({ productId: created.id });
    await tx.insert(priceHistory).values({ productId: created.id, newPrice: created.salePrice, actorId: actor.id });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "product_created",
      entityType: "product",
      entityId: created.id,
      entityName: created.nameRu,
      after: { sku: created.sku, salePrice: created.salePrice },
      ip: actor.ip,
    });
    return { id: created.id, nameRu: created.nameRu, nameUz: created.nameUz };
  });
}

export async function updateProduct(db: Db, actor: Actor, productId: string, input: z.infer<typeof updateProductInput>) {
  assertAdmin(actor);
  if (!isId(productId)) throw notFound();
  return db.transaction(async (tx) => {
    // Остаток блокируется первым, как при поступлении: товар не уйдёт в архив, пока его принимают.
    const [level] = await lockLevels(tx, [productId]);
    const [before] = await tx.select().from(products).where(eq(products.id, productId)).for("update");
    if (!before || !level) throw notFound();
    if (input.categoryId) await assertCategory(tx, input.categoryId);
    if (input.status === "archived" && level.onHand + level.inTransit > 0) throw new AppError(409, "product_has_stock");

    const [updated] = await tx
      .update(products)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(products.id, productId))
      .returning()
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? fieldError("sku", "sku_taken", 409) : error;
      });
    if (!updated) throw notFound();

    if (updated.salePrice !== before.salePrice) {
      await tx
        .insert(priceHistory)
        .values({ productId: updated.id, oldPrice: before.salePrice, newPrice: updated.salePrice, actorId: actor.id });
    }
    await syncStockAlerts(tx, [updated.id]);
    const changed = changes(auditFields(before), auditFields(updated));
    if (Object.keys(changed.after).length > 0) {
      await writeAudit(tx, {
        actorId: actor.id,
        action: "product_updated",
        entityType: "product",
        entityId: updated.id,
        entityName: updated.nameRu,
        ...changed,
        ip: actor.ip,
      });
    }
    return { id: updated.id, nameRu: updated.nameRu, nameUz: updated.nameUz };
  });
}

const auditFields = ({ sku, nameRu, nameUz, salePrice, minStock, tracksExpiry, status }: Product) => ({
  sku,
  nameRu,
  nameUz,
  salePrice,
  minStock,
  tracksExpiry,
  recordStatus: status,
});

/** Товары для выбора в поступлении. */
export async function listActiveProducts(db: Db, actor: Actor) {
  assertAdmin(actor);
  return db
    .select({
      id: products.id,
      sku: products.sku,
      nameRu: products.nameRu,
      nameUz: products.nameUz,
      tracksExpiry: products.tracksExpiry,
    })
    .from(products)
    .where(eq(products.status, "active"))
    .orderBy(alphabetical(products.nameRu));
}
