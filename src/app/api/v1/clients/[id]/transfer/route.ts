import { assertAdmin } from "@/server/auth/actor";
import { transferClient, transferInput } from "@/server/clients/service";
import { privateRoute, readBody } from "@/server/http";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await transferClient(db, actor, params.id ?? "", await readBody(req, transferInput)));
});
