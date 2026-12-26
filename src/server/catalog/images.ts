import { and, asc, eq } from "drizzle-orm";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { productImages, products } from "../db/schema";
import { AppError, notFound } from "../errors";
import { deletePhoto, preparePhoto, readPhoto, savePhoto } from "../photos";
import { isId } from "../validation";

const MAX_IMAGES = 8;

const lockProduct = async (db: Db, productId: string) => {
  const [product] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId)).for("update");
  if (!product) throw notFound();
};

export async function addImage(db: Db, actor: Actor, productId: string, source: Buffer) {
  assertAdmin(actor);
  if (!isId(productId)) throw notFound();
  const file = await preparePhoto(source);

  return db.transaction(async (tx) => {
    await lockProduct(tx, productId);
    const existing = await tx.select({ id: productImages.id }).from(productImages).where(eq(productImages.productId, productId));
    if (existing.length >= MAX_IMAGES) throw new AppError(409, "image_limit");
    const [created] = await tx.insert(productImages).values({ productId, isMain: existing.length === 0 }).returning();
    await savePhoto(created!.id, file);
    return { id: created!.id, isMain: created!.isMain };
  });
}

async function findImage(db: Db, imageId: string) {
  const [image] = isId(imageId) ? await db.select().from(productImages).where(eq(productImages.id, imageId)) : [];
  if (!image) throw notFound();
  return image;
}

export async function readImage(db: Db, actor: Actor, imageId: string) {
  assertOffice(actor);
  const image = await findImage(db, imageId);
  return readPhoto(image.id);
}

export async function makeMain(db: Db, actor: Actor, imageId: string) {
  assertAdmin(actor);
  await db.transaction(async (tx) => {
    const { productId } = await findImage(tx, imageId);
    await lockProduct(tx, productId);
    const image = await findImage(tx, imageId); // за время ожидания фото могли удалить
    await tx.update(productImages).set({ isMain: false }).where(and(eq(productImages.productId, productId), eq(productImages.isMain, true)));
    await tx.update(productImages).set({ isMain: true }).where(eq(productImages.id, image.id));
  });
}

export async function deleteImage(db: Db, actor: Actor, imageId: string) {
  assertAdmin(actor);
  const removed = await db.transaction(async (tx) => {
    const { productId } = await findImage(tx, imageId);
    await lockProduct(tx, productId);
    const image = await findImage(tx, imageId);
    await tx.delete(productImages).where(eq(productImages.id, image.id));
    if (image.isMain) {
      const [next] = await tx
        .select({ id: productImages.id })
        .from(productImages)
        .where(eq(productImages.productId, productId))
        .orderBy(asc(productImages.createdAt))
        .limit(1);
      if (next) await tx.update(productImages).set({ isMain: true }).where(eq(productImages.id, next.id));
    }
    return image.id;
  });
  await deletePhoto(removed);
}
