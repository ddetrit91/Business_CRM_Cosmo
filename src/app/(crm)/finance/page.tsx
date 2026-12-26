import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDateTime, formatSigned } from "@/components/format";
import { ExportButton } from "@/components/export-button";
import { ListFilters } from "@/components/list-filters";
import { Pager } from "@/components/pager";
import { RangeChip } from "@/components/range-chip";
import { Empty } from "@/components/scene";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { listTransactions, transactionFilter } from "@/server/finance/service";
import { requireAdmin } from "@/server/page";
import styles from "./finance.module.css";
import { FinanceHeader } from "./header";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("finance"))("title") });

const TYPES = ["all", "money", "payment", "refund", "correction", "charge"] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function FinancePage({ searchParams }: Props) {
  const actor = await requireAdmin();
  const params = await searchParams;
  const [t, list] = await Promise.all([getTranslations(), listTransactions(await getDb(), actor, transactionFilter.parse(params))]);
  return (
    <>
      <FinanceHeader actor={actor} current="transactions">
        <ExportButton report="transactions" params={params} />
      </FinanceHeader>
      <ListFilters
        search={t("orders.search")}
        selects={[{ name: "type", label: t("orders.show"), fallback: "all", options: TYPES.map((value) => ({ value, label: t(`finance.filters.${value}`) })) }]}
      />
      <RangeChip path="/finance" params={params} />
      {list.items.length === 0 ? (
        <Empty scene="finance">{t(params.q || params.type || params.from ? "finance.empty" : "finance.emptyList")}</Empty>
      ) : (
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">{t("finance.columns.operation")}</th>
              <th scope="col">{t("finance.columns.order")}</th>
              <th scope="col">{t("finance.columns.money")}</th>
              <th scope="col">{t("finance.columns.charge")}</th>
              <th scope="col">{t("finance.columns.when")}</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  {t(`finance.types.${row.type}`)}
                  {row.method && <small>{t(`orders.methods.${row.method}`)}{row.withCourier && `, ${t("finance.withCourier")}`}</small>}
                  {row.comment && <small>{row.comment}</small>}
                </th>
                <td data-label={t("finance.columns.order")}>
                  <Link href={`/orders/${row.orderId}`}>{row.orderNumber}</Link>
                  <small>{row.clientName}</small>
                </td>
                <td data-label={t("finance.columns.money")} className={table.number}>
                  {row.paidDelta ? <span className={row.paidDelta < 0 ? styles.minus : styles.plus}>{formatSigned(row.paidDelta)}</span> : "—"}
                </td>
                <td data-label={t("finance.columns.charge")} className={table.number}>{row.chargeDelta ? formatSigned(row.chargeDelta) : "—"}</td>
                <td data-label={t("finance.columns.when")}>
                  <time dateTime={row.createdAt.toISOString()} className={table.number}>{formatDateTime(row.createdAt)}</time>
                  <small>{row.actorName}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager path="/finance" page={list.page} pages={list.pages} params={params} />
    </>
  );
}
