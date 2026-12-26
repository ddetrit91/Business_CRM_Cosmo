import { assertAdmin } from "@/server/auth/actor";
import { categoryInput, createCategory, listCategories } from "@/server/catalog/service";
import { privateRoute, readBody } from "@/server/http";

export const GET = privateRoute(async ({ db, actor }) => Response.json({ items: await listCategories(db, actor) }));

export const POST = privateRoute(async ({ req, db, actor }) => {
  assertAdmin(actor);
  return Response.json(await createCategory(db, actor, await readBody(req, categoryInput)), { status: 201 });
});
