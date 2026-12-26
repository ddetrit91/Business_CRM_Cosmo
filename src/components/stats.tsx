import Link from "next/link";
import { useTranslations } from "next-intl";
import type { CSSProperties, ReactNode } from "react";
import { formatNumber } from "./format";
import styles from "./stats.module.css";

type Unit = "money" | "count";

/** Рядом с процентом всегда прежнее число: «+100%» от одной продажи не должно выглядеть успехом. */
export function Change({ now, before }: { now: number; before: number }) {
  const t = useTranslations("analytics");
  const percent = before > 0 ? Math.round(((now - before) / before) * 100) : null;
  return (
    <span className={styles.change}>
      {percent !== null && percent !== 0 && <strong>{percent > 0 ? "+" : "−"}{formatNumber(Math.abs(percent))}%</strong>} {t("before", { value: formatNumber(before) })}
    </span>
  );
}

type StatProps = { label: string; value: number; before?: number; unit?: Unit; href?: string; note?: string; tone?: "warn" };

export function Stat({ label, value, before, unit = "money", href, note, tone }: StatProps) {
  const common = useTranslations("common");
  const text = unit === "money" ? common("money", { value: formatNumber(value) }) : formatNumber(value);
  return (
    <div className={styles.stat} data-tone={tone}>
      <dt>{href ? <Link href={href}>{label}</Link> : label}</dt>
      <dd>
        {text}
        {before !== undefined && <Change now={value} before={before} />}
        {note && <span className={styles.change}>{note}</span>}
      </dd>
    </div>
  );
}

export const Stats = ({ children }: { children: ReactNode }) => <dl className={styles.stats}>{children}</dl>;

/** Полоска под числом: доля от самого большого значения в столбце. */
export const Bar = ({ value, max }: { value: number; max: number }) => (
  <span className={styles.bar} style={{ "--share": `${max > 0 ? Math.max(0, (value / max) * 100) : 0}%` } as CSSProperties} aria-hidden />
);
