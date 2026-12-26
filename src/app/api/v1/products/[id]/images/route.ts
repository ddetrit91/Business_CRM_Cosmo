import { assertAdmin } from "@/server/auth/actor";
import { addImage } from "@/server/catalog/images";
import { privateRoute } from "@/server/http";
import { readPhotoBody } from "@/server/photos";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  return Response.json(await addImage(db, actor, params.id ?? "", await readPhotoBody(req)), { status: 201 });
});
