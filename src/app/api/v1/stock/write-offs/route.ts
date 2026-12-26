import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { writeOff, writeOffInput } from "@/server/stock/service";

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await writeOff(db, actor, repeatKey(req), await readBody(req, writeOffInput)), { status: 201 });
});
