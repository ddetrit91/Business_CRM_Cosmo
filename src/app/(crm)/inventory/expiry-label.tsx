import { useTranslations } from "next-intl";
import { formatDay } from "@/components/format";
import styles from "@/components/table.module.css";
import type { LotView } from "@/server/stock/service";

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** Дата срока, а рядом со скорым или прошедшим сроком — сколько дней. */
export function ExpiryLabel({ lot, today }: { lot: Pick<LotView, "expiresOn" | "state">; today: string }) {
  const t = useTranslations("inventory");
  if (!lot.expiresOn) return <span>{t("noExpiry")}</span>;
  const days = daysBetween(today, lot.expiresOn);
  return (
    <>
      <span>{formatDay(lot.expiresOn)}</span>{" "}
      {lot.state === "expired" && <span className={styles.bad}>{t("daysAgo", { days: -days })}</span>}
      {lot.state === "expiring" && <span className={styles.warn}>{t("daysLeft", { days })}</span>}
    </>
  );
}
