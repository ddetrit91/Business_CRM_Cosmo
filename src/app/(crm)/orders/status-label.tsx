import { useTranslations } from "next-intl";
import table from "@/components/table.module.css";
import type { OrderRow } from "@/server/orders/queries";

const STATUS = { draft: "quiet", confirmed: "warn", packing: "warn", shipping: "warn", delivered: "good", cancelled: "quiet" } as const;
const PAYMENT = { unpaid: "warn", partial: "warn", paid: "good", overpaid: "bad", settled: "quiet" } as const;

export function StatusLabel({ status }: { status: OrderRow["status"] }) {
  const t = useTranslations("orders.statuses");
  return <span className={table[STATUS[status]]}>{t(status)}</span>;
}

export function PaymentLabel({ payment }: { payment: OrderRow["payment"] }) {
  const t = useTranslations("orders.payments");
  return payment ? <span className={table[PAYMENT[payment]]}>{t(payment)}</span> : <>—</>;
}
