import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { completeReturn, completeReturnInput } from "@/server/returns/service";
import { closeExtraLinks } from "@/server/payments/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  const result = await completeReturn(db, actor, params.id ?? "", repeatKey(req), await readBody(req, completeReturnInput));
  await closeExtraLinks(db);
  return Response.json(result);
});
