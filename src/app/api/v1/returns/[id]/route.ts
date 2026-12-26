import { privateRoute } from "@/server/http";
import { getReturn } from "@/server/returns/queries";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await getReturn(db, actor, params.id ?? "")));
