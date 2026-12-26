import { acceptInput, acceptReturn } from "@/server/deliveries/service";
import { privateRoute, readBody, repeatKey } from "@/server/http";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  return Response.json(await acceptReturn(db, actor, params.id ?? "", repeatKey(req), await readBody(req, acceptInput)));
});
