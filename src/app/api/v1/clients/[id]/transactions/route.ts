import { privateRoute } from "@/server/http";
import { clientTransactions } from "@/server/finance/service";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await clientTransactions(db, actor, params.id ?? "")));
