import { privateRoute, readQuery } from "@/server/http";
import { listTransactions, transactionFilter } from "@/server/finance/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listTransactions(db, actor, readQuery(req, transactionFilter))));
