import { useTranslations } from "next-intl";
import { formatDateTime, formatDay, formatNumber } from "@/components/format";
import { formatInterval } from "../../deliveries/interval";
import type { OrderCard } from "@/server/orders/queries";
import styles from "../orders.module.css";

/** Всё, что происходило с заказом: кто, когда и что изменилось. */
export function EventFeed({ order }: { order: OrderCard }) {
  const t = useTranslations("orders");
  const common = useTranslations("common");
  const reasons = useTranslations("delivery");
  const returns = useTranslations("returns");

  function details(data: Record<string, unknown>) {
    const money = (value: unknown) => common("money", { value: formatNumber(Math.abs(Number(value))) });
    return [
      typeof data.return === "string" && data.return,
      typeof data.returnReason === "string" && returns(`reasons.${data.returnReason as "other"}`),
      data.totalBefore !== undefined && data.totalBefore !== data.totalAfter && t("eventTotal", { before: formatNumber(Number(data.totalBefore)), after: formatNumber(Number(data.totalAfter)) }),
      data.total !== undefined && t("eventCharge", { value: money(data.total) }),
      data.amount !== undefined && money(data.amount),
      typeof data.method === "string" && t(`methods.${data.method as "cash"}`),
      typeof data.courier === "string" && data.courier,
      typeof data.day === "string" && formatDay(data.day),
      (typeof data.from === "string" || typeof data.to === "string") && formatInterval(reasons, data.from as string | null, data.to as string | null),
      typeof data.failReason === "string" && reasons(`reasons.${data.failReason as "other"}`),
      typeof data.recipient === "string" && t("recipientLine", { name: data.recipient }),
      typeof data.owner === "string" && data.owner,
      data.bonus !== undefined && t("eventBonus", { value: formatNumber(Number(data.bonus)) }),
      data.bonusTaken !== undefined && t("eventBonusTaken", { value: formatNumber(Number(data.bonusTaken)) }),
      data.bonusBack !== undefined && t("eventBonusBack", { value: formatNumber(Number(data.bonusBack)) }),
    ].filter(Boolean);
  }

  return (
    <ol className={styles.feed}>
      {order.events.map((event) => {
        const parts = details(event.data);
        return (
          <li key={event.id}>
            <p>
              {t(`events.${event.type}`)}
              {parts.length > 0 && <span>{parts.join(", ")}</span>}
              {event.comment && <span>{event.comment}</span>}
            </p>
            <small>{formatDateTime(event.createdAt)}, {event.actorName}</small>
          </li>
        );
      })}
      <li>
        <p>{t("events.created")}</p>
        <small>{formatDateTime(order.createdAt)}, {order.createdByName}</small>
      </li>
    </ol>
  );
}
