import { disconnect } from "@/server/calendar/service";
import { privateRoute } from "@/server/http";

export const POST = privateRoute(async ({ db, actor }) => Response.json(await disconnect(db, actor)));
