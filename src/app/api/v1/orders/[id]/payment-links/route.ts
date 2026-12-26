import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { createLink, linkInput } from "@/server/payments/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  return Response.json(await createLink(db, actor, params.id ?? "", repeatKey(req), await readBody(req, linkInput)), { status: 201 });
});
