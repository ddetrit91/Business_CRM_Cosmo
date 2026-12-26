import { useTranslations } from "next-intl";
import table from "@/components/table.module.css";
import type { DeliveryCard } from "@/server/deliveries/queries";

const TONE = { assigned: "quiet", in_transit: "warn", delivered: "good", failed: "bad", returned: "quiet", cancelled: "quiet" } as const;

export function DeliveryStatus({ status }: { status: DeliveryCard["status"] }) {
  const t = useTranslations("delivery.statuses");
  return <span className={table[TONE[status]]}>{t(status)}</span>;
}
