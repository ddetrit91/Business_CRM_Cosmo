import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Flow } from "@/components/flow";
import { formatDateTime, formatNumber, formatSigned, localName } from "@/components/format";
import page from "@/components/page.module.css";
import table from "@/components/table.module.css";
import { toLocale } from "@/i18n/config";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { requireOffice } from "@/server/page";
import { getReturn } from "@/server/returns/queries";
import orderStyles from "../../orders/orders.module.css";
import { returnedPart } from "@/server/orders/calc";
import { ReturnActions } from "../drawers";
import { ReturnEffects } from "../effects";
import styles from "../returns.module.css";
import { ReturnStatus } from "../status-label";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("returns"))("columns.number") });

const STEPS = ["requested", "approved", "completed"] as const;

export default async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOffice();
  const item = await getReturn(await getDb(), actor, (await params).id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const [t, locale] = await Promise.all([getTranslations(), getLocale().then(toLocale)]);
  const isAdmin = actor.role === "admin";
  const isDone = item.status === "completed";
  const money = (value: number) => t("common.money", { value: formatNumber(value) });
  // До приёма товара суммы предварительные: как если бы привезли всё, что заявлено.
  const rows = item.items.map((row) => (isDone ? row : { ...row, ...returnedPart({ quantity: row.bought, lineNet: row.lineNet, lineBonus: row.lineBonus }, row.returnedBefore, row.quantity) }));
  const total = (key: "net" | "bonus") => rows.reduce((sum, row) => sum + row[key], 0);
  const history = [
    { key: "byRequest", at: item.createdAt, name: item.createdByName },
    { key: "byApprove", at: item.approvedAt, name: item.approvedByName },
    { key: isDone ? "byComplete" : "byReject", at: item.closedAt, name: item.closedByName },
  ] as const;
  return (
    <>
      <header className={page.heading}>
        <Link href="/returns" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("returns.title")}
        </Link>
        <div className={page.header}>
          <h1>{item.number}</h1>
          <div className={page.actions}>{isAdmin && <ReturnActions item={item} />}</div>
        </div>
        <p>
          <ReturnStatus status={item.status} /> <Link href={`/orders/${item.order.id}`}>{item.order.number}</Link>, {item.clientName}
        </p>
      </header>
      <Flow label={t("returns.progress")} steps={STEPS.map((step) => ({ key: step, label: t(`returns.steps.${step}`) }))} current={item.status} />

      <div className={orderStyles.columns}>
        <div>
          <section className={page.section}>
            <h2>{t("returns.what")}</h2>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">{t("returns.columns.product")}</th>
                  <th scope="col">{t("returns.columns.asked")}</th>
                  {isDone && <th scope="col">{t("returns.columns.good")}</th>}
                  {isDone && <th scope="col">{t("returns.columns.damaged")}</th>}
                  {item.status !== "rejected" && <th scope="col">{t("returns.columns.sum")}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      <Link href={`/inventory/${row.productId}`}>{localName(locale, row)}</Link>
                      <small>{row.sku}</small>
                    </th>
                    <td data-label={t("returns.columns.asked")} className={table.number}>{t("common.pieces", { value: formatNumber(row.quantity) })}</td>
                    {isDone && <td data-label={t("returns.columns.good")} className={table.number}>{formatNumber(row.good)}</td>}
                    {isDone && <td data-label={t("returns.columns.damaged")} className={table.number}>{formatNumber(row.damaged)}</td>}
                    {item.status !== "rejected" && <td data-label={t("returns.columns.sum")} className={table.number}>{money(row.net)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className={page.section}>
            <h2>{t("returns.reason")}</h2>
            <p>{t(`returns.reasons.${item.reason}`)}</p>
            {item.comment && <p className={orderStyles.comment}>{item.comment}</p>}
            {item.rejectReason && <p className={orderStyles.problem}>{item.rejectReason}</p>}
          </section>
        </div>
        <div>
          {isDone && (
            <section className={`${page.section} ${orderStyles.money}`}>
              <h2>{t("returns.result")}</h2>
              <dl className={orderStyles.sums}>
                <div><dt>{t("returns.credit")}</dt><dd>{money(total("net"))}</dd></div>
                {item.bonuses.map((row) => (
                  <div key={row.type}><dt>{t("clients.bonuses")}: {t(`clients.bonusTypes.${row.type}`)}</dt><dd>{formatSigned(row.delta)}</dd></div>
                ))}
              </dl>
              {item.order.remaining < 0 && (
                <div className={styles.refund}>
                  <p>{t("returns.stillRefund", { value: money(-item.order.remaining) })}</p>
                  {isAdmin && <Link href={`/orders/${item.order.id}`} className="button">{t("returns.toOrder")}</Link>}
                </div>
              )}
            </section>
          )}
          {item.basis && (
            <section className={page.section}>
              <h2>{t("returns.estimate")}</h2>
              <ReturnEffects basis={item.basis} balance={item.clientBalance} remaining={item.order.remaining} net={total("net")} bonus={total("bonus")} />
              <p className={page.muted}>{t("returns.estimateHint")}</p>
            </section>
          )}
          <section className={page.section}>
            <h2>{t("returns.history")}</h2>
            <ol className={orderStyles.feed}>
              {history.map(
                ({ key, at, name }) =>
                  at && (
                    <li key={key}>
                      <p>{t(`returns.${key}`)}</p>
                      <small>{formatDateTime(at)}, {name}</small>
                    </li>
                  ),
              )}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}
