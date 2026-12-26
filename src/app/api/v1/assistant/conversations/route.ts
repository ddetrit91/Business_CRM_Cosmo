import { listConversations } from "@/server/assistant/service";
import { privateRoute } from "@/server/http";

export const GET = privateRoute(async ({ db, actor }) => Response.json(await listConversations(db, actor)));
