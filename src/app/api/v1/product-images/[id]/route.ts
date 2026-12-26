import { deleteImage, makeMain, readImage } from "@/server/catalog/images";
import { privateRoute } from "@/server/http";
import { photoResponse } from "@/server/photos";

export const GET = privateRoute(async ({ db, actor, params }) => photoResponse(await readImage(db, actor, params.id ?? "")));

/** Сделать главным. */
export const PATCH = privateRoute(async ({ db, actor, params }) => {
  await makeMain(db, actor, params.id ?? "");
  return new Response(null, { status: 204 });
});

export const DELETE = privateRoute(async ({ db, actor, params }) => {
  await deleteImage(db, actor, params.id ?? "");
  return new Response(null, { status: 204 });
});
