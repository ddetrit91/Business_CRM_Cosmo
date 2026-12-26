"use client";

import { CheckCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { callApi } from "@/components/api";
import { NOTICES_EVENT } from "@/components/bell";
import { useToast } from "@/components/toast";

const read = async (body: { ids: number[] } | { upTo: number }, networkError: string) => {
  const result = await callApi("/notifications/read", "POST", body, networkError);
  if (result.ok) window.dispatchEvent(new Event(NOTICES_EVENT));
  return result;
};

/** Переход к записи сразу отмечает уведомление прочитанным. */
export function NoticeLink({ id, href, isNew, children }: { id: number; href: string; isNew: boolean; children: ReactNode }) {
  return (
    <Link href={href} onClick={() => isNew && void read({ ids: [id] }, "")}>
      {children}
    </Link>
  );
}

export function ReadAllButton({ upTo }: { upTo: number }) {
  const t = useTranslations("notifications");
  const common = useTranslations("common");
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  async function run() {
    setPending(true);
    const result = await read({ upTo }, common("networkError"));
    setPending(false);
    if (result.ok) router.refresh();
    else toast(result.error.message);
  }
  return (
    <button type="button" className="button" disabled={pending} onClick={run}>
      <CheckCheck size={18} aria-hidden /> {t("readAll")}
    </button>
  );
}
