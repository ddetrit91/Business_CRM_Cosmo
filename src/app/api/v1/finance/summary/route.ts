import { privateRoute } from "@/server/http";
import { financeSummary } from "@/server/finance/service";

export const GET = privateRoute(async ({ db, actor }) => Response.json(await financeSummary(db, actor)));
