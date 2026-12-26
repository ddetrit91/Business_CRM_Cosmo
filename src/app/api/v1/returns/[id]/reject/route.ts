import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { rejectInput, rejectReturn } from "@/server/returns/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await rejectReturn(db, actor, params.id ?? "", repeatKey(req), await readBody(req, rejectInput)));
});
