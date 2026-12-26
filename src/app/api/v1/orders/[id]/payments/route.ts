import { assertOffice } from "@/server/auth/actor";
import { privateRoute, readBody, repeatKey } from "@/server/http";
import { addPayment, paymentInput } from "@/server/finance/service";
import { closeExtraLinks } from "@/server/payments/service";

export const POST = privateRoute(async ({ req, db, actor, params }) => {
  assertOffice(actor);
  const result = await addPayment(db, actor, params.id ?? "", repeatKey(req), await readBody(req, paymentInput));
  await closeExtraLinks(db);
  return Response.json(result, { status: 201 });
});
