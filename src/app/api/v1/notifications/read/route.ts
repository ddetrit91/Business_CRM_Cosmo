import { privateRoute, readBody } from "@/server/http";
import { markRead, readInput } from "@/server/notifications/service";

export const POST = privateRoute(async ({ req, db, actor }) => Response.json(await markRead(db, actor, await readBody(req, readInput))));
