import { isCourier } from "@/server/deliveries/access";
import { courierDeliveries, deliveryFilter, listDeliveries } from "@/server/deliveries/queries";
import { assignDelivery, assignInput } from "@/server/deliveries/service";
import { privateRoute, readBody, readQuery, repeatKey } from "@/server/http";

/** Курьер получает только свои доставки, без цен и долгов. */
export const GET = privateRoute(async ({ req, db, actor }) =>
  Response.json(isCourier(actor) ? await courierDeliveries(db, actor) : await listDeliveries(db, actor, readQuery(req, deliveryFilter))),
);

export const POST = privateRoute(async ({ req, db, actor }) =>
  Response.json(await assignDelivery(db, actor, repeatKey(req), await readBody(req, assignInput)), { status: 201 }),
);
