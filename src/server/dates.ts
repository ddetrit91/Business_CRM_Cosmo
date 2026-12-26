import { TIME_ZONE } from "@/i18n/config";

const isoDay = new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE });

/** Сегодня по Ташкенту, вида 2026-12-23. Такие строки можно сравнивать как даты. */
export const today = () => isoDay.format(new Date());

/** Полночь по Ташкенту. Часы в Узбекистане не переводят, поэтому сдвиг постоянный. */
export const startOfDay = (day: string) => new Date(`${day}T00:00:00+05:00`);

export function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
