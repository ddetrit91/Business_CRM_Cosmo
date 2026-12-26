import { completeDelivery, completeInput } from "@/server/deliveries/service";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { closeExtraLinks } from "@/server/payments/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  const result = await completeDelivery(db, actor, params.id ?? "", repeatKey(req), await readBody(req, completeInput));
  await closeExtraLinks(db);
  return Response.json(result);
});
