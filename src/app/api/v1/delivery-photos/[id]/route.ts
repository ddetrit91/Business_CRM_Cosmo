import { readDeliveryPhoto } from "@/server/deliveries/photos";
import { privateRoute } from "@/server/http";
import { photoResponse } from "@/server/photos";

export const GET = privateRoute(async ({ db, actor, params }) => photoResponse(await readDeliveryPhoto(db, actor, params.id ?? "")));
