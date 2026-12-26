import { useTranslations } from "next-intl";
import table from "@/components/table.module.css";
import type { Return } from "@/server/db/schema";

const TONE = { requested: "warn", approved: "warn", completed: "good", rejected: "quiet" } as const;

export function ReturnStatus({ status }: { status: Return["status"] }) {
  const t = useTranslations("returns.statuses");
  return <span className={table[TONE[status]]}>{t(status)}</span>;
}
