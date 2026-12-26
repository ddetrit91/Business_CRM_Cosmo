import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { adjustLot, adjustmentInput } from "@/server/stock/service";

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await adjustLot(db, actor, repeatKey(req), await readBody(req, adjustmentInput)), { status: 201 });
});
