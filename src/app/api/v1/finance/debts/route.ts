import { privateRoute, readQuery } from "@/server/http";
import { debtFilter, listDebts } from "@/server/finance/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listDebts(db, actor, readQuery(req, debtFilter))));
