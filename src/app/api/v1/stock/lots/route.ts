import { privateRoute, readQuery } from "@/server/http";
import { listLots, lotFilter } from "@/server/stock/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json({ items: await listLots(db, actor, readQuery(req, lotFilter)) }));
