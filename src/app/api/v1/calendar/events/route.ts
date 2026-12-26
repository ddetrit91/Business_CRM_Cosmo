import { assertOffice } from "@/server/auth/actor";
import { eventInput, saveEvent } from "@/server/calendar/service";
import { privateRoute, readBody } from "@/server/http";

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertOffice(actor);
  return Response.json(await saveEvent(db, actor, await readBody(req, eventInput)));
});
