"use client";

import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { ReportName } from "@/server/reports/service";
import { useToast } from "./toast";

type Params = Record<string, string | string[] | undefined>;
/** Большой отчёт собирается дольше обычного запроса. */
const TIMEOUT = 90_000;

/** Скачивает отчёт с теми же условиями, что на экране. Если не получилось, говорит почему. */
export function ExportButton({ report, params = {} }: { report: ReportName; params?: Params }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, setPending] = useState(false);

  async function download() {
    setPending(true);
    try {
      const query = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      const response = await fetch(`/api/v1/reports/${report}?${query}`, { signal: AbortSignal.timeout(TIMEOUT) });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return toast(error.message ?? t("common.networkError"));
      }
      const name = response.headers.get("content-disposition")?.match(/filename\*=UTF-8''(.+)$/)?.[1];
      const url = URL.createObjectURL(await response.blob());
      Object.assign(document.createElement("a"), { href: url, download: name ? decodeURIComponent(name) : "report.xlsx" }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast(t("reports.done"));
    } catch {
      toast(t("common.networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <button type="button" data-guide="export" className="button" disabled={pending} onClick={download}>
      <Download size={18} aria-hidden /> {t(pending ? "reports.preparing" : "reports.download")}
    </button>
  );
}
