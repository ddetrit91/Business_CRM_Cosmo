import Link from "next/link";
import { useTranslations } from "next-intl";
import type { CSSProperties } from "react";
import styles from "./column-chart.module.css";
import { formatNumber } from "./format";
import table from "./table.module.css";

export type ChartPoint = { key: string; label: string; short: string; value: number; href: string };
type Props = { title: string; points: ChartPoint[] };

/** Верх шкалы и шаг: круглые числа, не больше четырёх делений. */
function scale(max: number) {
  if (max <= 0) return { top: 1, ticks: [] };
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((value) => value >= rough)!;
  const count = Math.ceil(max / step);
  return { top: step * count, ticks: Array.from({ length: count }, (_, index) => step * (index + 1)) };
}

/** Столбики одного показателя. Каждый открывает записи, из которых получился. Те же числа есть в таблице под графиком. */
export function ColumnChart({ title, points }: Props) {
  const t = useTranslations();
  const { top, ticks } = scale(Math.max(...points.map((point) => point.value)));
  const compact = (value: number) => {
    if (value >= 1_000_000) return t("analytics.millions", { value: formatNumber(value / 1_000_000) });
    return value >= 1_000 ? t("analytics.thousands", { value: formatNumber(value / 1_000) }) : formatNumber(value);
  };
  const money = (value: number) => t("common.money", { value: formatNumber(value) });
  // Подписи не должны слипаться: оставляем не больше семи, последнюю всегда.
  const every = Math.ceil(points.length / 7);
  return (
    <figure className={styles.chart}>
      <figcaption>{title}</figcaption>
      <div className={styles.plot}>
        {ticks.map((tick) => (
          <span key={tick} className={styles.tick} style={{ bottom: `${(tick / top) * 100}%` }} aria-hidden>
            {compact(tick)}
          </span>
        ))}
        <ol>
          {points.map((point, index) => (
            <li key={point.key} data-side={index < points.length / 3 ? "left" : index > (points.length * 2) / 3 ? "right" : "middle"}>
              <Link href={point.href} aria-label={`${point.label}: ${money(point.value)}`}>
                <span className={styles.column} style={{ "--height": `${(point.value / top) * 100}%` } as CSSProperties} data-empty={point.value === 0} />
                <span className={styles.tip} aria-hidden>
                  <strong>{money(point.value)}</strong> {point.label}
                </span>
              </Link>
              {(points.length - 1 - index) % every === 0 && <small aria-hidden>{point.short}</small>}
            </li>
          ))}
        </ol>
      </div>
      <details>
        <summary>{t("analytics.asTable")}</summary>
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">{t("analytics.period")}</th>
              <th scope="col">{title}</th>
            </tr>
          </thead>
          <tbody>
            {points.filter((point) => point.value > 0).map((point) => (
              <tr key={point.key}>
                <th scope="row"><Link href={point.href}>{point.label}</Link></th>
                <td data-label={title} className={table.number}>{money(point.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
