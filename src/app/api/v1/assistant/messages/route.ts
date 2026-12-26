import { askAssistant, questionInput } from "@/server/assistant/service";
import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody } from "@/server/http";

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertOffice(actor);
  return Response.json(await askAssistant(db, actor, await readBody(req, questionInput)), { status: 201 });
});
