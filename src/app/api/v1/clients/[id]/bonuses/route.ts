import { privateRoute } from "@/server/http";
import { clientBonuses } from "@/server/bonuses/service";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await clientBonuses(db, actor, params.id ?? "")));
