import { periodFilter } from "@/server/analytics/period";
import { analyticsSummary } from "@/server/analytics/service";
import { privateRoute, readQuery } from "@/server/http";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await analyticsSummary(db, actor, readQuery(req, periodFilter))));
