"use client";

import { Copy, Link2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { ActionButton } from "@/components/action-button";
import { Drawer } from "@/components/drawer";
import { DrawerButton, useFinish } from "@/components/drawer-button";
import { NumberField, toNumber } from "@/components/fields";
import { formatDateTime, formatNumber } from "@/components/format";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import type { OrderCard } from "@/server/orders/queries";
import styles from "../orders.module.css";
import { useLinkWatch } from "./use-link-watch";

const PROBLEMS = ["insufficient_funds", "expired_card", "incorrect_cvc", "not_created"] as const;
const isKnown = (code: string): code is (typeof PROBLEMS)[number] => (PROBLEMS as readonly string[]).includes(code);

/** Ссылки на оплату картой и возвраты на карту, которые ещё не завершились. Завершённые видны среди операций. */
export function OnlinePayments({ order }: { order: OrderCard }) {
  const t = useTranslations("online");
  const { isEnabled, links, refunds } = order.online;
  // Старые неудачи интереса не представляют: достаточно последней ссылки.
  const link = links[0];
  const isWaiting = order.canEdit && isEnabled && !!link && ["creating", "active", "processing"].includes(link.status);
  useLinkWatch(link, isWaiting);
  if (!link && refunds.length === 0) return null;
  return (
    <ul className={styles.online}>
      {link && (
        <li>
          <p>
            <strong>{t("linkFor", { value: formatNumber(link.amount) })}</strong> {t(`statuses.${link.status}`)}
          </p>
          {link.status === "active" && link.expiresAt && <small>{t("until", { date: formatDateTime(link.expiresAt) })}</small>}
          {link.problem && <small className={styles.problem}>{t(`problems.${isKnown(link.problem) ? link.problem : "declined"}`)}</small>}
          {isWaiting && <small>{t("watching")}</small>}
          {isWaiting && (
            <div className={styles.buttons}>
              {link.url && <CopyButton url={link.url} />}
              <ActionButton path={`/payment-links/${link.id}/refresh`} method="POST" done={t("checked")}>
                <RefreshCw size={18} aria-hidden /> {t("check")}
              </ActionButton>
              {link.status === "active" && (
                <ActionButton path={`/payment-links/${link.id}/close`} method="POST" done={t("closed")} confirm>
                  {t("close")}
                </ActionButton>
              )}
            </div>
          )}
        </li>
      )}
      {refunds.map((refund) => (
        <li key={refund.id}>
          <p>
            <strong>{t("refundFor", { value: formatNumber(refund.amount) })}</strong> {t(`refundStatuses.${refund.status}`)}
          </p>
          <small>{formatDateTime(refund.createdAt)}</small>
        </li>
      ))}
    </ul>
  );
}

function CopyButton({ url }: { url: string }) {
  const t = useTranslations("online");
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast(t("copied"));
    } catch {
      // Буфер обмена закрыт: показываем ссылку, чтобы её можно было выделить.
      window.prompt(t("copy"), url);
    }
  }
  return (
    <button type="button" className="button" onClick={copy}>
      <Copy size={18} aria-hidden /> {t("copy")}
    </button>
  );
}

export function LinkButton({ order }: { order: OrderCard }) {
  const t = useTranslations("online");
  return (
    <DrawerButton label={t("create")} icon={<Link2 size={18} aria-hidden />}>
      {(close) => <LinkDrawer order={order} onClose={close} />}
    </DrawerButton>
  );
}

function LinkDrawer({ order, onClose }: { order: OrderCard; onClose: () => void }) {
  const t = useTranslations("online");
  const words = useTranslations("orders");
  const common = useTranslations("common");
  const finish = useFinish();
  const { bind, form, set, send, pending, error } = useForm({ amount: String(order.remaining) });
  return (
    <Drawer
      title={t("createTitle")}
      submitLabel={t("createSubmit")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/orders/${order.id}/payment-links`, "POST", { amount: toNumber(form.amount) }), t("created"))}
      onClose={onClose}
    >
      <NumberField label={words("amount")} hint={words("payHint", { value: common("money", { value: formatNumber(order.remaining) }) })} autoFocus {...bind("amount")} onChange={(amount) => set({ amount })} />
      <p>{t("createHint")}</p>
      <p>{t("testMode")}</p>
    </Drawer>
  );
}
