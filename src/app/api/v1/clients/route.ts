import { assertOffice } from "@/server/auth/actor";
import { clientFilter, createClient, createClientInput, listClients } from "@/server/clients/service";
import { privateRoute, readBody, readQuery } from "@/server/http";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listClients(db, actor, readQuery(req, clientFilter))));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertOffice(actor);
  return Response.json(await createClient(db, actor, await readBody(req, createClientInput)), { status: 201 });
});
