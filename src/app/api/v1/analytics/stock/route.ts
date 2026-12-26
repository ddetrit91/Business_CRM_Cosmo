import { stockReport } from "@/server/analytics/service";
import { privateRoute } from "@/server/http";

export const GET = privateRoute(async ({ db, actor }) => Response.json(await stockReport(db, actor)));
