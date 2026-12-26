import { getDb } from "@/server/db/client";
import { errorResponse } from "@/server/http";
import { requireProvider } from "@/server/payments/provider";
import { handleEvent } from "@/server/payments/service";

/** Сюда пишет платёжная система, а не сотрудник: вместо входа проверяется подпись сообщения. */
export async function POST(req: Request) {
  try {
    const event = await requireProvider().readEvent(await req.text(), req.headers.get("stripe-signature") ?? "");
    await handleEvent(await getDb(), event);
    return Response.json({ received: true });
  } catch (error) {
    return errorResponse(req, error);
  }
}
