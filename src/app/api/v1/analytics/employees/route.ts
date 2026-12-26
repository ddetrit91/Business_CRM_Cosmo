import { periodFilter } from "@/server/analytics/period";
import { employeeReport } from "@/server/analytics/service";
import { privateRoute, readQuery } from "@/server/http";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json({ items: await employeeReport(db, actor, readQuery(req, periodFilter)) }));
