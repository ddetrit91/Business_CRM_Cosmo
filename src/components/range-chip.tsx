import { X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatDay } from "./format";
import styles from "./page.module.css";

type Params = Record<string, string | string[] | undefined>;

/** Список открыли из дашборда за определённые дни. Показывает их и даёт убрать это условие. */
export function RangeChip({ path, params }: { path: string; params: Params }) {
  const t = useTranslations("analytics");
  const { from, to, page: _, by: __, ...rest } = params;
  const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!isDay(from) && !isDay(to)) return null;
  const query = new URLSearchParams(Object.entries(rest).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const days = [from, to].filter(isDay).map(formatDay);
  return (
    <p className={styles.chip}>
      {t("period")}: {[...new Set(days)].join(" – ")}
      <Link href={`${path}?${query}`} aria-label={t("clearPeriod")} title={t("clearPeriod")}>
        <X size={16} aria-hidden />
      </Link>
    </p>
  );
}
