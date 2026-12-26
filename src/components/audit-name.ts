import type { Messages } from "@/i18n/config";

type Item = { entityType: string; entityName: string | null };
type Key = "audit.settings" | "audit.unknown" | `reports.names.${keyof Messages["reports"]["names"]}`;

/** Над чем было действие. Отчёт хранится коротким именем, чтобы показать его на языке читающего. */
export function auditName(t: (key: Key) => string, { entityType, entityName }: Item) {
  if (entityType === "report") return t(`reports.names.${entityName as "summary"}`);
  return entityName ?? t(entityType === "settings" ? "audit.settings" : "audit.unknown");
}
