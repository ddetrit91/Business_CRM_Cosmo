import { assertCanFinish } from "@/server/deliveries/access";
import { addPhoto } from "@/server/deliveries/photos";
import { privateRoute, repeatKey } from "@/server/http";
import { readPhotoBody } from "@/server/photos";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertCanFinish(actor);
  return Response.json(await addPhoto(db, actor, params.id ?? "", repeatKey(req), await readPhotoBody(req)), { status: 201 });
});
