import { getCourierDelivery } from "@/server/deliveries/queries";
import { cancelDelivery, changeDelivery, changeInput } from "@/server/deliveries/service";
import { privateRoute, readBody, repeatKey } from "@/server/http";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await getCourierDelivery(db, actor, params.id ?? "")));

export const PATCH = privateRoute(async ({ req, db, actor, params }) =>
  Response.json(await changeDelivery(db, actor, params.id ?? "", repeatKey(req), await readBody(req, changeInput))),
);

/** Отмена назначения. Запись остаётся в истории заказа. */
export const DELETE = privateRoute(async ({ db, actor, params }) => {
  await cancelDelivery(db, actor, params.id ?? "");
  return new Response(null, { status: 204 });
});
