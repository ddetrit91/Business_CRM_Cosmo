import { privateRoute } from "@/server/http";
import { refreshLink } from "@/server/payments/service";

export const POST = privateRoute(async ({ db, actor, params }) => Response.json(await refreshLink(db, actor, params.id ?? "")));
