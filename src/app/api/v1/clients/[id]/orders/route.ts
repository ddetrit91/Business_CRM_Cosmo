import { privateRoute, readQuery } from "@/server/http";
import { clientOrders, orderFilter } from "@/server/orders/queries";

export const GET = privateRoute(async ({ req, db, actor, params }) => Response.json(await clientOrders(db, actor, params.id ?? "", readQuery(req, orderFilter))));
