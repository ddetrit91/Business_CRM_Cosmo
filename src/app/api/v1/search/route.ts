import { privateRoute, readQuery } from "@/server/http";
import { searchAll, searchFilter } from "@/server/search/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await searchAll(db, actor, readQuery(req, searchFilter))));
