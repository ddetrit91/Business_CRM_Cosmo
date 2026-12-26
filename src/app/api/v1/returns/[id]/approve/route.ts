import { privateRoute, repeatKey } from "@/server/http";
import { approveReturn } from "@/server/returns/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => Response.json(await approveReturn(db, actor, params.id ?? "", repeatKey(req))));
