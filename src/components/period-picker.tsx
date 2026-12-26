import Form from "next/form";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PERIODS, type Period } from "@/server/analytics/period";
import { TextField } from "./fields";
import { formatDay } from "./format";
import styles from "./period-picker.module.css";

const PRESETS = PERIODS.filter((name) => name !== "custom");

export const formatRange = ({ from, to }: { from: string; to: string }) => (from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`);

/** Выбранный период для адреса. Дни нужны только своему: остальные считаются от сегодня. */
export const periodParams = ({ period, from, to }: Period): Record<string, string> => ({ period, ...(period === "custom" && { from, to }) });

/** Период хранится в адресе: ссылку можно отправить, а «Назад» вернёт прежний. */
export function PeriodPicker({ path, period, extra = {} }: { path: string; period: Period; extra?: Record<string, string> }) {
  const t = useTranslations("analytics");
  return (
    <div data-guide="period" className={styles.picker}>
      <nav aria-label={t("period")}>
        {PRESETS.map((name) => (
          <Link key={name} href={`${path}?${new URLSearchParams({ ...extra, period: name })}`} aria-current={period.period === name ? "true" : undefined} scroll={false}>
            {t(`periods.${name}`)}
          </Link>
        ))}
        <details key={`${period.from}${period.to}`} className={styles.custom}>
          <summary data-current={period.period === "custom"}>{period.period === "custom" ? formatRange(period) : t("periods.custom")}</summary>
          <Form action={path} scroll={false}>
            {Object.entries(extra).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
            <input type="hidden" name="period" value="custom" />
            <TextField label={t("from")} type="date" name="from" defaultValue={period.from} required />
            <TextField label={t("to")} type="date" name="to" defaultValue={period.to} required />
            <button className="button primary">{t("apply")}</button>
          </Form>
        </details>
      </nav>
      <p>{t("compared", { range: formatRange(period), previous: formatRange(period.previous) })}</p>
    </div>
  );
}
