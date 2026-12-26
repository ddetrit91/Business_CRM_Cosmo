import { assertAdmin } from "@/server/auth/actor";
import { handoverInput, handOverCash, listCourierCash } from "@/server/finance/service";
import { privateRoute, readBody, repeatKey } from "@/server/http";

export const GET = privateRoute(async ({ db, actor }) => Response.json(await listCourierCash(db, actor)));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await handOverCash(db, actor, repeatKey(req), await readBody(req, handoverInput)), { status: 201 });
});
