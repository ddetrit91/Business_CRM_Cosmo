import { and, gte, lt, sql, type AnyColumn } from "drizzle-orm";
import { z } from "zod";
import { addDays, startOfDay, today } from "../dates";
import { day } from "../validation";

export const PERIODS = ["today", "yesterday", "7d", "30d", "month", "custom"] as const;
const MAX_DAYS = 731;

export type Range = { from: string; to: string };
export type Period = Range & { period: (typeof PERIODS)[number]; days: number; previous: Range };

const optional = day.optional().catch(undefined);
export const periodFilter = z.object({ period: z.enum(PERIODS).catch("30d"), from: optional, to: optional }).transform(resolvePeriod);

const daysBetween = (from: string, to: string) => Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000) + 1;

function rangeOf(period: Period["period"], from?: string, to?: string): Range | null {
  const now = today();
  if (period === "today") return { from: now, to: now };
  if (period === "yesterday") return { from: addDays(now, -1), to: addDays(now, -1) };
  if (period === "7d") return { from: addDays(now, -6), to: now };
  if (period === "month") return { from: `${now.slice(0, 8)}01`, to: now };
  if (period === "30d") return { from: addDays(now, -29), to: now };
  return from && to && from <= to && to <= now && daysBetween(from, to) <= MAX_DAYS ? { from, to } : null;
}

/** Рядом с выбранным периодом — предыдущий той же длины. Неверный свой период заменяется последними 30 днями. */
export function resolvePeriod(input: { period: Period["period"]; from?: string; to?: string }): Period {
  const chosen = rangeOf(input.period, input.from, input.to);
  const range = chosen ?? rangeOf("30d")!;
  const days = daysBetween(range.from, range.to);
  return { ...range, period: chosen ? input.period : "30d", days, previous: { from: addDays(range.from, -days), to: addDays(range.from, -1) } };
}

/** Момент времени попадает в дни периода. Граница суток — полночь по Ташкенту. */
export const within = (column: AnyColumn, { from, to }: Range) => and(gte(column, startOfDay(from)), lt(column, startOfDay(addDays(to, 1))))!;

/** Для списков, где период необязателен. */
export const optionalRange = { from: optional, to: optional };
export const withinOptional = (column: AnyColumn, { from, to }: { from?: string; to?: string }) =>
  and(from ? gte(column, startOfDay(from)) : undefined, to ? lt(column, startOfDay(addDays(to, 1))) : undefined);

type Unit = "day" | "week" | "month";
/** До полутора месяцев столбик — день, до полугода — неделя, дальше — месяц. */
export const unitFor = (days: number): Unit => (days <= 45 ? "day" : days <= 190 ? "week" : "month");

/** Начало дня, недели или месяца по Ташкенту, вида 2026-12-21. */
export const bucketOf = (column: AnyColumn, unit: Unit) => sql<string>`to_char(date_trunc(${sql.raw(`'${unit}'`)}, ${column} at time zone 'Asia/Tashkent'), 'YYYY-MM-DD')`;

/** Все столбики периода, включая пустые. Крайние обрезаны по границам периода. */
export function bucketsOf({ from, to }: Range, unit: Unit) {
  const buckets: (Range & { key: string })[] = [];
  let start = from;
  while (start <= to) {
    const date = new Date(`${start}T00:00:00Z`);
    const key = unit === "day" ? start : unit === "month" ? `${start.slice(0, 8)}01` : addDays(start, -((date.getUTCDay() + 6) % 7));
    const next = unit === "day" ? addDays(start, 1) : unit === "week" ? addDays(key, 7) : `${addDays(key, 31).slice(0, 8)}01`;
    const last = addDays(next, -1);
    buckets.push({ key, from: start, to: last < to ? last : to });
    start = next;
  }
  return buckets;
}
