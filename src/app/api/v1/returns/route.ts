import { privateRoute, readBody, readQuery, repeatKey } from "@/server/http";
import { listReturns, returnFilter } from "@/server/returns/queries";
import { createReturn, createReturnInput } from "@/server/returns/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listReturns(db, actor, readQuery(req, returnFilter))));

export const POST = privateRoute(async ({ req, db, actor }) =>
  Response.json(await createReturn(db, actor, repeatKey(req), await readBody(req, createReturnInput)), { status: 201 }),
);
