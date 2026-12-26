type Words = (key: "fromTime" | "toTime", values: Record<string, string>) => string;

/** «10:00–12:00», «с 10:00», «до 12:00». Пусто, если время не указали. */
export function formatInterval(t: Words, from: string | null, to: string | null) {
  if (from && to) return `${from}–${to}`;
  if (from) return t("fromTime", { from });
  return to ? t("toTime", { to }) : "";
}
