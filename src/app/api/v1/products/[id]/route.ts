import { assertAdmin } from "@/server/auth/actor";
import { getProduct, updateProduct, updateProductInput } from "@/server/catalog/service";
import { privateRoute, readBody } from "@/server/http";

export const GET = privateRoute(async ({ db, actor, params }) => Response.json(await getProduct(db, actor, params.id ?? "")));

export const PATCH = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await updateProduct(db, actor, params.id ?? "", await readBody(req, updateProductInput)));
});
