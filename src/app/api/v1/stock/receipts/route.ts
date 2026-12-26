import { assertAdmin } from "@/server/auth/actor";
import { privateRoute, readBody, readQuery, repeatKey } from "@/server/http";
import { createReceipt, listReceipts, movementFilter, receiptInput } from "@/server/stock/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listReceipts(db, actor, readQuery(req, movementFilter))));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await createReceipt(db, actor, repeatKey(req), await readBody(req, receiptInput)), { status: 201 });
});
