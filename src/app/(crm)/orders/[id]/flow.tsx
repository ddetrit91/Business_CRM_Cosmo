import { useTranslations } from "next-intl";
import { Flow } from "@/components/flow";
import type { OrderCard } from "@/server/orders/queries";

const STEPS = ["draft", "confirmed", "packing", "shipping", "delivered"] as const;

export function OrderFlow({ status }: { status: OrderCard["status"] }) {
  const t = useTranslations("orders");
  return <Flow label={t("progress")} steps={STEPS.map((step) => ({ key: step, label: t(`statuses.${step}`) }))} current={status} />;
}
