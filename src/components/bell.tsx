"use client";

import { Bell as BellIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { callApi } from "./api";
import styles from "./shell.module.css";

const CHECK_EVERY = 60_000;
/** Страница уведомлений сообщает, что часть из них прочитана. */
export const READ_EVENT = "crm:notifications-read";

/** Счётчик новых уведомлений. Обновляется раз в минуту и при возвращении на вкладку. */
export function Bell({ unread }: { unread: number }) {
  const t = useTranslations("notifications");
  const pathname = usePathname();
  const [state, setState] = useState({ count: unread, hasGrown: false });

  const show = useCallback((count: number) => setState((current) => (current.count === count ? current : { count, hasGrown: count > current.count })), []);
  useEffect(() => show(unread), [unread, show]);

  useEffect(() => {
    const check = async () => {
      if (document.hidden) return;
      const result = await callApi<{ unread: number }>("/notifications?state=unread", "GET", undefined, "");
      if (result.ok) show(result.data.unread);
    };
    void check();
    const timer = setInterval(check, CHECK_EVERY);
    document.addEventListener("visibilitychange", check);
    window.addEventListener(READ_EVENT, check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(READ_EVENT, check);
    };
  }, [show]);

  const { count, hasGrown } = state;
  return (
    <Link href="/notifications" className={styles.bell} aria-current={pathname === "/notifications" ? "page" : undefined}>
      <BellIcon size={20} aria-hidden />
      <span>{t("title")}</span>
      {count > 0 && (
        <span key={count} className={styles.count} data-grew={hasGrown} aria-label={t("unread", { count })}>
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}
