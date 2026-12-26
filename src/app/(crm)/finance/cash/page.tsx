import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { formatDateTime, formatNumber } from "@/components/format";
import page from "@/components/page.module.css";
import { Empty } from "@/components/scene";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { listCourierCash } from "@/server/finance/service";
import { requireAdmin } from "@/server/page";
import { FinanceHeader } from "../header";
import { HandoverButton } from "./handover-button";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("finance"))("tabs.cash") });

export default async function CashPage() {
  const actor = await requireAdmin();
  const [t, { couriers, handovers }] = await Promise.all([getTranslations(), listCourierCash(await getDb(), actor)]);
  return (
    <>
      <FinanceHeader actor={actor} current="cash" />
      {couriers.length === 0 ? (
        <Empty scene="finance">{t("finance.noCash")}</Empty>
      ) : (
        <table data-guide="couriers" className={table.table}>
          <thead>
            <tr>
              <th scope="col">{t("finance.columns.courier")}</th>
              <th scope="col">{t("finance.totals.courierCash")}</th>
              <th scope="col"><span className={table.hidden}>{t("finance.accept")}</span></th>
            </tr>
          </thead>
          <tbody>
            {couriers.map((courier) => (
              <tr key={courier.id}>
                <th scope="row">{courier.fullName}</th>
                <td data-label={t("finance.totals.courierCash")} className={table.number}>{t("common.money", { value: formatNumber(courier.amount) })}</td>
                <td><HandoverButton courier={courier} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {handovers.length > 0 && (
        <section className={page.section}>
          <h2>{t("finance.handovers")}</h2>
          <table className={table.table}>
            <thead>
              <tr>
                <th scope="col">{t("finance.columns.courier")}</th>
                <th scope="col">{t("orders.amount")}</th>
                <th scope="col">{t("finance.columns.when")}</th>
              </tr>
            </thead>
            <tbody>
              {handovers.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    {row.courierName}
                    {row.comment && <small>{row.comment}</small>}
                  </th>
                  <td data-label={t("orders.amount")} className={table.number}>{t("common.money", { value: formatNumber(row.amount) })}</td>
                  <td data-label={t("finance.columns.when")}>
                    <span className={table.number}>{formatDateTime(row.createdAt)}</span>
                    <small>{t("finance.acceptedBy", { name: row.actorName })}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
