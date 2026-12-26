import { periodFilter } from "@/server/analytics/period";
import { productReport } from "@/server/analytics/service";
import { privateRoute, readQuery } from "@/server/http";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json({ items: await productReport(db, actor, readQuery(req, periodFilter)) }));
