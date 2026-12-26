import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { formatDateTime, formatNumber } from "@/components/format";
import { Logo } from "@/components/logo";
import { toLocale } from "@/i18n/config";
import { getDb } from "@/server/db/client";
import { findReceipt } from "@/server/receipts/service";
import { ReceiptButtons } from "./buttons";
import styles from "./receipt.module.css";

// Адрес чека — это и есть доступ к нему, поэтому другим сайтам он не передаётся.
export const metadata: Metadata = { referrer: "no-referrer" };

/** Чек для клиента и для компании. Входа не требует: доступ даёт подпись в адресе. Телефона и адреса клиента здесь нет. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const receipt = await findReceipt(await getDb(), (await params).token);
  const locale = toLocale(receipt?.client.language);
  const [t, common, methods] = await Promise.all([
    getTranslations({ locale, namespace: "receipt" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "orders.methods" }),
  ]);
  if (!receipt) {
    return (
      <main className={styles.page}>
        <h1>{t("missingTitle")}</h1>
        <p>{t("missingText")}</p>
      </main>
    );
  }
  const { order, client, items } = receipt;
  const money = (value: number) => common("money", { value: formatNumber(value) });
  const extra = [
    { label: t("discount"), value: -order.discount },
    { label: t("bonus"), value: -order.bonus },
    { label: t("delivery"), value: order.delivery },
  ].filter((row) => row.value !== 0);
  return (
    <main className={styles.page} lang={locale}>
      <article className={styles.receipt}>
        <header>
          <Logo size={36} />
          <strong>{common("appName")}</strong>
        </header>
        <h1>{t("title")}</h1>
        {receipt.isReversed && <p className={styles.reversed}>{t("reversed")}</p>}
        <dl>
          <div><dt>{t("number")}</dt><dd>{receipt.number}</dd></div>
          <div><dt>{t("date")}</dt><dd>{formatDateTime(receipt.paidAt)}</dd></div>
          <div><dt>{t("order")}</dt><dd>{order.number}</dd></div>
          <div><dt>{t("client")}</dt><dd>{client.name}{client.salon && <small>{client.salon}</small>}</dd></div>
          {receipt.method && <div><dt>{t("method")}</dt><dd>{methods(receipt.method)}</dd></div>}
        </dl>
        <h2>{t("items")}</h2>
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <span>{locale === "ru" ? item.nameRu : item.nameUz}<small>{item.quantity} × {formatNumber(item.unitPrice)}</small></span>
              <span>{money(item.lineTotal)}</span>
            </li>
          ))}
          {extra.map((row) => <li key={row.label}><span>{row.label}</span><span>{money(row.value)}</span></li>)}
        </ul>
        <dl>
          <div><dt>{t("total")}</dt><dd>{money(order.total)}</dd></div>
          <div className={styles.paid}><dt>{t("paid")}</dt><dd>{money(receipt.amount)}</dd></div>
          {receipt.refunded > 0 && <div><dt>{t("refunded")}</dt><dd>{money(receipt.refunded)}</dd></div>}
        </dl>
        <p className={styles.note}>{t("note")}</p>
      </article>
      <ReceiptButtons labels={{ print: t("print"), copy: t("copy"), copied: t("copied") }} />
    </main>
  );
}
