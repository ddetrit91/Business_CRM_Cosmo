import { Receipt } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { createToken } from "@/server/receipts/token";

/** Тот же чек, что видит клиент. Открывается в новой вкладке, чтобы не потерять заказ. */
export async function ReceiptLink({ paymentId }: { paymentId: string }) {
  const token = createToken("receipt", paymentId);
  if (!token) return null;
  const t = await getTranslations("receipt");
  return (
    <a href={`/receipt/${token}`} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 32 }}>
      <Receipt size={16} aria-hidden /> {t("link")}
    </a>
  );
}
