import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatDateTime, formatNumber, formatSigned } from "@/components/format";
import page from "@/components/page.module.css";
import type { clientBonuses } from "@/server/bonuses/service";
import styles from "../clients.module.css";
import { AdjustBonusButton } from "./adjust-bonus-button";

type Props = { clientId: string; bonuses: Awaited<ReturnType<typeof clientBonuses>>; isAdmin: boolean };

export function Bonuses({ clientId, bonuses, isAdmin }: Props) {
  const t = useTranslations("clients");
  return (
    <section data-guide="bonuses" className={page.section}>
      <div className={page.sectionHead}>
        <h2>{t("bonuses")}</h2>
        {isAdmin && <AdjustBonusButton clientId={clientId} balance={bonuses.balance} />}
      </div>
      <p className={styles.balance}>
        <strong>{formatNumber(bonuses.balance)}</strong> {t("points")}
      </p>
      {bonuses.items.length === 0 ? (
        <p className={page.muted}>{t("noBonuses")}</p>
      ) : (
        <ol className={styles.bonuses}>
          {bonuses.items.map((item) => (
            <li key={item.id}>
              <strong className={item.delta < 0 ? styles.minus : styles.plus}>{formatSigned(item.delta)}</strong>
              <span>
                {t(`bonusTypes.${item.type}`)} {item.orderId && <Link href={`/orders/${item.orderId}`}>{item.orderNumber}</Link>}
                {item.comment && <small>{item.comment}</small>}
                <small>
                  {formatDateTime(item.createdAt)}
                  {item.actorName && `, ${item.actorName}`}
                </small>
              </span>
              <span>{t("balanceAfter", { value: formatNumber(item.balance) })}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
