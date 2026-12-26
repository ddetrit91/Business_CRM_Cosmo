import { createHash } from "node:crypto";
import { and, count, eq, gte, isNull, or } from "drizzle-orm";
import type { Actor } from "../auth/actor";
import type { Db } from "../db/client";
import { clients, deliveries, deliveryPhotos, orders } from "../db/schema";
import { AppError, notFound } from "../errors";
import { once } from "../idempotency";
import { readableBy } from "../orders/access";
import { preparePhoto, readPhoto, savePhoto } from "../photos";
import { isId } from "../validation";
import { assertCanFinish, isCourier, lockDelivery } from "./access";
import { contactsHiddenBefore } from "./queries";

const MAX_PHOTOS = 5;

export async function addPhoto(db: Db, actor: Actor, deliveryId: string, key: string, source: Buffer) {
  assertCanFinish(actor);
  const file = await preparePhoto(source);
  const hash = createHash("sha256").update(source).digest("hex");
  return once(db, actor, key, ["delivery_photo", deliveryId, hash], async (tx) => {
    const { delivery } = await lockDelivery(tx, actor, deliveryId, "in_transit");
    const [existing] = await tx.select({ value: count() }).from(deliveryPhotos).where(eq(deliveryPhotos.deliveryId, delivery.id));
    if ((existing?.value ?? 0) >= MAX_PHOTOS) throw new AppError(409, "photo_limit");
    const [created] = await tx.insert(deliveryPhotos).values({ deliveryId: delivery.id, actorId: actor.id }).returning();
    await savePhoto(created!.id, file);
    return { id: created!.id };
  });
}

/** Фото видят те, кому виден заказ, и курьер, пока ему открыты контакты клиента. */
export async function readDeliveryPhoto(db: Db, actor: Actor, photoId: string) {
  const access = isCourier(actor)
    ? and(eq(deliveries.courierId, actor.id), or(isNull(deliveries.finishedAt), gte(deliveries.finishedAt, contactsHiddenBefore())))
    : readableBy(actor);
  const [photo] = isId(photoId)
    ? await db
        .select({ id: deliveryPhotos.id })
        .from(deliveryPhotos)
        .innerJoin(deliveries, eq(deliveries.id, deliveryPhotos.deliveryId))
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .innerJoin(clients, eq(clients.id, orders.clientId))
        .where(and(eq(deliveryPhotos.id, photoId), access))
    : [];
  if (!photo) throw notFound();
  return readPhoto(photo.id);
}
