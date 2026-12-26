"use client";

import { BadgeCheck, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { callApi } from "./api";
import { formatNumber } from "./format";
import styles from "./payment-notice.module.css";

export type Notice = { id: number; type: string; href: string; params: Record<string, unknown> };

/** Последняя оплата, о которой в этом браузере уже сообщили: после обновления страницы сообщение не всплывает снова. */
const SEEN = "crm:last-paid";
const SHOWN = 3;

/** Из новых уведомлений выбирает оплаты клиентов, которых человек ещё не видел. */
export function takeNewPayments(items: Notice[], storage: Pick<Storage, "getItem" | "setItem">): Notice[] {
  const newest = Math.max(0, ...items.map((item) => item.id));
  const stored = storage.getItem(SEEN);
  const seen = Number(stored ?? newest);
  if (stored === null || newest > seen) storage.setItem(SEEN, String(newest));
  return items.filter((item) => item.type === "online_paid" && item.id > seen).slice(0, SHOWN);
}

/** Клиент оплатил заказ: сообщение остаётся на экране, пока его не закроют или не откроют заказ. */
export function PaymentNotice({ payments, onRead }: { payments: Notice[]; onRead: () => void }) {
  const t = useTranslations("notifications");
  const common = useTranslations("common");
  const router = useRouter();
  const pathname = usePathname();
  const [closed, setClosed] = useState<number[]>([]);
  const visible = payments.filter(({ id }) => !closed.includes(id));

  // Открытый заказ сразу показывает новую оплату.
  const isHere = payments.some(({ href }) => href === pathname);
  useEffect(() => {
    if (isHere) router.refresh();
  }, [isHere, payments, router]);

  async function close(id: number) {
    setClosed((current) => [...current, id]);
    const result = await callApi("/notifications/read", "POST", { ids: [id] }, "");
    if (result.ok) onRead();
  }

  if (visible.length === 0) return null;
  return createPortal(
    <div role="status" className={styles.slot}>
      {visible.map(({ id, href, params }) => (
        <div key={id} className={styles.card}>
          <BadgeCheck size={26} aria-hidden />
          <div>
            <p>{t("types.online_paid", { amount: formatNumber(Number(params.amount)), number: String(params.number) })}</p>
            <Link href={href} onClick={() => void close(id)}>
              {t("openOrder")}
            </Link>
          </div>
          <button type="button" aria-label={common("close")} onClick={() => void close(id)}>
            <X size={18} aria-hidden />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
