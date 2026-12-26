import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { cancelOrder, cancelInput } from "@/server/orders/service";
import { closeExtraLinks } from "@/server/payments/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  const result = await cancelOrder(db, actor, params.id ?? "", repeatKey(req), await readBody(req, cancelInput));
  await closeExtraLinks(db);
  return Response.json(result);
});
