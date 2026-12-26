import { useTranslations } from "next-intl";
import { formatDateTime, formatDay } from "@/components/format";
import type { OrderCard } from "@/server/orders/queries";
import styles from "./deliveries.module.css";
import { formatInterval } from "./interval";
import { DeliveryPhotos } from "./photos";
import { DeliveryStatus } from "./status-label";

/** Все попытки доставки одного заказа, последняя сверху. */
export function Attempts({ deliveries }: { deliveries: OrderCard["deliveries"] }) {
  const t = useTranslations("delivery");
  const orders = useTranslations("orders");
  if (deliveries.length === 0) return null;
  return (
    <ul className={styles.attempts}>
      {deliveries.map((item) => (
        <li key={item.id}>
          <p className={styles.attemptHead}>
            <strong>{item.courierName}</strong> <DeliveryStatus status={item.status} />
          </p>
          <small>
            {[deliveries.length > 1 && t("attempt", { number: item.attempt }), formatDay(item.plannedOn), formatInterval(t, item.plannedFrom, item.plannedTo)].filter(Boolean).join(", ")}
          </small>
          {item.finishedAt && item.status !== "cancelled" && <small>{formatDateTime(item.finishedAt)}</small>}
          {item.recipientName && <small>{orders("recipientLine", { name: item.recipientName })}</small>}
          {item.failReason && <small>{[t(`reasons.${item.failReason}`), item.failComment].filter(Boolean).join(". ")}</small>}
          {item.proofComment && <small>{item.proofComment}</small>}
          <DeliveryPhotos ids={item.photos} />
        </li>
      ))}
    </ul>
  );
}
