import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { formatDateTime, formatSigned, localName } from "@/components/format";
import type { listMovements } from "@/server/stock/service";
import styles from "./inventory.module.css";

type Movement = Awaited<ReturnType<typeof listMovements>>["items"][number] & {
  productId?: string;
  nameRu?: string;
  nameUz?: string;
};

/** Лента движений: что произошло, на сколько изменился остаток, кто и почему. */
export function MovementList({ items }: { items: Movement[] }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  return (
    <ol className={styles.movements}>
      {items.map((item) => {
        // Продажа меняет только то, что было в пути, резерв — только обещанное.
        const delta = item.onHandDelta || item.reservedDelta || item.inTransitDelta;
        const leaves = item.onHandDelta < 0 || item.type === "sale";
        const details = [
          item.reason && t(`reasons.${item.reason}`),
          item.receiptNumber,
          item.orderNumber && t("movementOrder", { number: item.orderNumber }),
          item.lotNumber && t("lotNamed", { number: item.lotNumber }),
          item.comment,
        ].filter(Boolean);
        return (
          <li key={item.id}>
            <strong className={leaves ? styles.minus : item.onHandDelta > 0 ? styles.plus : undefined}>
              {formatSigned(delta)}
            </strong>
            <div>
              {item.productId && (
                <Link href={`/inventory/${item.productId}`}>{localName(locale, { nameRu: item.nameRu ?? "", nameUz: item.nameUz ?? "" })}</Link>
              )}
              <p>{t(`movementTypes.${item.type}`)}</p>
              {details.length > 0 && <small>{details.join(", ")}</small>}
            </div>
            <p>
              <time dateTime={item.createdAt.toISOString()}>{formatDateTime(item.createdAt)}</time>
              <small>{item.actorName}</small>
            </p>
          </li>
        );
      })}
    </ol>
  );
}
