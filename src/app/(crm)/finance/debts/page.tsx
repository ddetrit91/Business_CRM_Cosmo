import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDay, formatNumber, formatPhone } from "@/components/format";
import { ExportButton } from "@/components/export-button";
import { ListFilters } from "@/components/list-filters";
import { Pager } from "@/components/pager";
import { Empty } from "@/components/scene";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { debtFilter, listDebts } from "@/server/finance/service";
import { requireAdmin } from "@/server/page";
import { FinanceHeader } from "../header";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("finance"))("tabs.debts") });

const STATES = ["all", "overdue", "refund"] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function DebtsPage({ searchParams }: Props) {
  const actor = await requireAdmin();
  const params = await searchParams;
  const filter = debtFilter.parse(params);
  const [t, list] = await Promise.all([getTranslations(), listDebts(await getDb(), actor, filter)]);
  return (
    <>
      <FinanceHeader actor={actor} current="debts">
        <ExportButton report="debts" params={params} />
      </FinanceHeader>
      <ListFilters selects={[{ name: "state", label: t("orders.show"), fallback: "all", options: STATES.map((value) => ({ value, label: t(`finance.debtStates.${value}`) })) }]} />
      {list.items.length === 0 ? (
        <Empty scene="finance">{t(`finance.debtEmpty.${filter.state}`)}</Empty>
      ) : (
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">{t("orders.columns.number")}</th>
              <th scope="col">{t("orders.columns.client")}</th>
              <th scope="col">{t(filter.state === "refund" ? "finance.totals.toRefund" : "finance.totals.debt")}</th>
              <th scope="col">{t("finance.columns.delivered")}</th>
              <th scope="col">{t("orders.columns.owner")}</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((row) => (
              <tr key={row.id}>
                <th scope="row"><Link href={`/orders/${row.id}`}>{row.number}</Link></th>
                <td data-label={t("orders.columns.client")}>
                  <Link href={`/clients/${row.clientId}`}>{row.clientName}</Link>
                  <small>{formatPhone(row.clientPhone)}</small>
                </td>
                <td data-label={t(filter.state === "refund" ? "finance.totals.toRefund" : "finance.totals.debt")} className={table.number}>
                  {t("common.money", { value: formatNumber(Math.abs(row.remaining)) })}
                </td>
                <td data-label={t("finance.columns.delivered")} className={table.number}>
                  {row.deliveredAt ? formatDay(row.deliveredAt) : "—"}
                  {row.isOverdue && row.remaining > 0 && <small><span className={table.bad}>{t("finance.overdue")}</span></small>}
                </td>
                <td data-label={t("orders.columns.owner")}>{row.ownerName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager path="/finance/debts" page={list.page} pages={list.pages} params={params} />
    </>
  );
}
