import { getConversation } from "@/server/assistant/service";
import { privateRoute } from "@/server/http";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await getConversation(db, actor, params.id ?? "")));
