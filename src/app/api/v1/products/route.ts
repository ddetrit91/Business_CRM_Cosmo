import { assertAdmin } from "@/server/auth/actor";
import { createProduct, createProductInput, listProducts, productFilter } from "@/server/catalog/service";
import { privateRoute, readBody, readQuery } from "@/server/http";

export const GET = privateRoute(async ({ req, db, actor }) => Response.json(await listProducts(db, actor, readQuery(req, productFilter))));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await createProduct(db, actor, await readBody(req, createProductInput)), { status: 201 });
});
