import { failDelivery, failInput } from "@/server/deliveries/service";
import { privateRoute, readBody, repeatKey } from "@/server/http";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  return Response.json(await failDelivery(db, actor, params.id ?? "", repeatKey(req), await readBody(req, failInput)));
});
