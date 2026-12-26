import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { shipOrder, shipInput } from "@/server/orders/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  return Response.json(await shipOrder(db, actor, params.id ?? "", repeatKey(req), await readBody(req, shipInput)));
});
