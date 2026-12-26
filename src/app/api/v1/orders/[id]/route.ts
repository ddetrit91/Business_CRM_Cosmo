import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { getOrder } from "@/server/orders/queries";
import { deleteDraft, updateOrder, updateOrderInput } from "@/server/orders/service";
import { closeExtraLinks } from "@/server/payments/service";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await getOrder(db, actor, params.id ?? "")));

export const PATCH = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  const result = await updateOrder(db, actor, params.id ?? "", repeatKey(req), await readBody(req, updateOrderInput));
  await closeExtraLinks(db);
  return Response.json(result);
});

export const DELETE = privateRoute(async ({ db, actor, params }) => {
  await deleteDraft(db, actor, params.id ?? "");
  return new Response(null, { status: 204 });
});
