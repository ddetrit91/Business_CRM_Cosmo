import { assertAdmin } from "@/server/auth/actor";
import { addRefund, refundInput } from "@/server/finance/service";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { refundOnline } from "@/server/payments/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertAdmin(actor);
  const { method, ...input } = await readBody(req, refundInput);
  const [orderId, key] = [params.id ?? "", repeatKey(req)];
  const result = method === "online" ? await refundOnline(db, actor, orderId, key, input) : await addRefund(db, actor, orderId, key, { ...input, method });
  return Response.json(result, { status: 201 });
});
