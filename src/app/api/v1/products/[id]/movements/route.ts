import { privateRoute, readQuery } from "@/server/http";
import { listMovements, movementFilter } from "@/server/stock/service";

export const GET = privateRoute(async ({ req, db, actor, params }) =>
  Response.json(await listMovements(db, actor, params.id ?? "", readQuery(req, movementFilter))),
);
