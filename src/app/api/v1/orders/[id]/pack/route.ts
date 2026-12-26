import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { packOrder, packInput } from "@/server/orders/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  return Response.json(await packOrder(db, actor, params.id ?? "", repeatKey(req), await readBody(req, packInput)));
});
