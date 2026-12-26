import { redirect } from "next/navigation";
import { getDb } from "@/server/db/client";
import { logError } from "@/server/errors";
import { settleReturned } from "@/server/payments/service";
import { createToken, readToken } from "@/server/receipts/token";
import { PayScreen } from "../pay-screen";

/** Оплата подтвердилась — показываем чек. Иначе остаётся нейтральное «Спасибо» без данных заказа. */
async function findReceiptToken(token: string) {
  const paymentId = readToken("link", token);
  if (!paymentId) return null;
  try {
    const entryId = await settleReturned(await getDb(), paymentId);
    return entryId && createToken("receipt", entryId);
  } catch (error) {
    logError("payments/return", error);
    return null;
  }
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { payment } = await searchParams;
  const token = typeof payment === "string" ? await findReceiptToken(payment) : null;
  if (token) redirect(`/receipt/${token}`);
  return <PayScreen searchParams={searchParams} result="success" />;
}
