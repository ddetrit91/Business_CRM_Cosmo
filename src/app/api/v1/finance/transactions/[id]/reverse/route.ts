import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { reverseTransaction, reverseInput } from "@/server/finance/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await reverseTransaction(db, actor, params.id ?? "", repeatKey(req), await readBody(req, reverseInput)), { status: 201 });
});
