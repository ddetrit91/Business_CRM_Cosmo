import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody } from "@/server/http";
import { readSettings, settingsInput, updateSettings } from "@/server/settings/service";

export const GET = privateRoute(async ({ db, actor }) => Response.json(await readSettings(db, actor)));

export const PATCH = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await updateSettings(db, actor, await readBody(req, settingsInput)));
});
