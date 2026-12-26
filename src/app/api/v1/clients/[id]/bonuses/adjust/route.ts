import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { adjustBonus, adjustBonusInput } from "@/server/bonuses/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await adjustBonus(db, actor, params.id ?? "", repeatKey(req), await readBody(req, adjustBonusInput)), { status: 201 });
});
