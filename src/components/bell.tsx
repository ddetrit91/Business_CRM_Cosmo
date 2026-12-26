"use client";

import { Bell as BellIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { callApi } from "./api";
import { PaymentNotice, takeNewPayments, type Notice } from "./payment-notice";
import styles from "./shell.module.css";

const CHECK_EVERY = 30_000;
/** Уведомления изменились: часть прочитана или на открытой странице заказа пришла оплата. */
export const NOTICES_EVENT = "crm:notifications-read";

/** Счётчик новых уведомлений. Обновляется раз в полминуты и при возвращении на вкладку. Об оплате клиента сообщает сразу на экране. */
export function Bell({ unread }: { unread: number }) {
  const t = useTranslations("notifications");
  const pathname = usePathname();
  const [state, setState] = useState({ count: unread, hasGrown: false });

  const [payments, setPayments] = useState<Notice[]>([]);

  const show = useCallback((count: number) => setState((current) => (current.count === count ? current : { count, hasGrown: count > current.count })), []);
  useEffect(() => show(unread), [unread, show]);

  useEffect(() => {
    const check = async () => {
      if (document.hidden) return;
      const result = await callApi<{ unread: number; items: Notice[] }>("/notifications?state=unread", "GET", undefined, "");
      if (!result.ok) return;
      show(result.data.unread);
      const paid = takeNewPayments(result.data.items, localStorage);
      if (paid.length > 0) setPayments((current) => [...paid, ...current].slice(0, 3));
    };
    void check();
    const timer = setInterval(check, CHECK_EVERY);
    document.addEventListener("visibilitychange", check);
    window.addEventListener(NOTICES_EVENT, check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener(NOTICES_EVENT, check);
    };
  }, [show]);

  const { count, hasGrown } = state;
  return (
    <>
      <Link href="/notifications" className={styles.bell} aria-current={pathname === "/notifications" ? "page" : undefined}>
        <BellIcon size={20} aria-hidden />
        <span>{t("title")}</span>
        {count > 0 && (
          <span key={count} className={styles.count} data-grew={hasGrown} aria-label={t("unread", { count })}>
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
      <PaymentNotice payments={payments} onRead={() => window.dispatchEvent(new Event(NOTICES_EVENT))} />
    </>
  );
}
