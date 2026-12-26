import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, readQuery, repeatKey } from "@/server/http";
import { listOrders, orderFilter } from "@/server/orders/queries";
import { createOrder, createOrderInput } from "@/server/orders/service";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listOrders(db, actor, readQuery(req, orderFilter))));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertOffice(actor);
  return Response.json(await createOrder(db, actor, repeatKey(req), await readBody(req, createOrderInput)), { status: 201 });
});
