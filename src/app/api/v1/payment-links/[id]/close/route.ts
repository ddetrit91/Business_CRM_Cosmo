import { privateRoute } from "@/server/http";
import { closeLink } from "@/server/payments/service";

export const POST = privateRoute(async ({ db, actor, params }) => Response.json(await closeLink(db, actor, params.id ?? "")));
