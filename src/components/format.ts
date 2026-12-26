import { TIME_ZONE, type Locale } from "@/i18n/config";

const dateTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const isoDay = new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE });
const number = new Intl.NumberFormat("ru-RU");

/** Числовой формат одинаков для обоих языков интерфейса. */
export const formatDateTime = (value: Date) => dateTime.format(value);
export const formatNumber = (value: number) => number.format(value);
export const formatSigned = (value: number) => (value > 0 ? `+${formatNumber(value)}` : formatNumber(value).replace("-", "−"));

/** 2026-12-23 → 23.12.2026. Для момента времени берётся день по Ташкенту. */
export const formatDay = (day: string | Date) =>
  (typeof day === "string" ? day : isoDay.format(day)).split("-").reverse().join(".");

/** +998901234567 → +998 90 123-45-67 */
export const formatPhone = (phone: string) => phone.replace(/^(\+998)(\d{2})(\d{3})(\d{2})(\d{2})$/, "$1 $2 $3-$4-$5");

export const localName = (locale: Locale, item: { nameRu: string; nameUz: string }) => (locale === "ru" ? item.nameRu : item.nameUz);
