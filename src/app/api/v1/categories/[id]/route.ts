import { assertAdmin } from "@/server/auth/actor";
import { categoryInput, updateCategory } from "@/server/catalog/service";
import { privateRoute, readBody } from "@/server/http";

export const PATCH = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await updateCategory(db, actor, params.id ?? "", await readBody(req, categoryInput)));
});
