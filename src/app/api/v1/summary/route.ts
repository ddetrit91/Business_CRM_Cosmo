import { privateRoute } from "@/server/http";
import { morningSummary } from "@/server/summary/service";

export const GET = privateRoute(async ({ db, actor }) => Response.json(await morningSummary(db, actor)));
