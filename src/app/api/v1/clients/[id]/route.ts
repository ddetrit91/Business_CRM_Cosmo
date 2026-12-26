import { assertOffice } from "@/server/auth/actor";
import { getClient, updateClient, updateClientInput } from "@/server/clients/service";
import { privateRoute, readBody } from "@/server/http";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await getClient(db, actor, params.id ?? "")));

export const PATCH = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  return Response.json(await updateClient(db, actor, params.id ?? "", await readBody(req, updateClientInput)));
});
