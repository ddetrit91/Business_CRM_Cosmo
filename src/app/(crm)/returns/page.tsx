import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDay, formatNumber } from "@/components/format";
import { ListFilters } from "@/components/list-filters";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { RangeChip } from "@/components/range-chip";
import { Empty, Scene } from "@/components/scene";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { requireOffice } from "@/server/page";
import { listReturns, returnFilter } from "@/server/returns/queries";
import { ReturnStatus } from "./status-label";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("returns"))("title") });

const STATES = ["open", "requested", "approved", "completed", "rejected", "all"] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ReturnsPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const params = await searchParams;
  const [t, list] = await Promise.all([getTranslations(), listReturns(await getDb(), actor, returnFilter.parse(params))]);
  const isAdmin = actor.role === "admin";
  return (
    <>
      <header className={page.header}>
        <Scene name="returns" />
        <h1>{t("returns.title")}</h1>
      </header>
      <ListFilters
        search={t("returns.search")}
        selects={[{ name: "state", label: t("returns.show"), fallback: "open", options: STATES.map((value) => ({ value, label: t(`returns.states.${value}`) })) }]}
      />
      <RangeChip path="/returns" params={params} />
      {list.items.length === 0 ? (
        <Empty scene="returns">{t(params.q || params.state || params.from ? "returns.empty" : "returns.emptyList")}</Empty>
      ) : (
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">{t("returns.columns.number")}</th>
              <th scope="col">{t("returns.columns.order")}</th>
              <th scope="col">{t("returns.columns.client")}</th>
              <th scope="col">{t("returns.columns.status")}</th>
              <th scope="col">{t("returns.columns.reason")}</th>
              {isAdmin && <th scope="col">{t("returns.columns.owner")}</th>}
            </tr>
          </thead>
          <tbody>
            {list.items.map((item) => (
              <tr key={item.id}>
                <th scope="row" className={table.number}>
                  <Link href={`/returns/${item.id}`}>{item.number}</Link>
                  <small>{formatDay(item.createdAt)}</small>
                </th>
                <td data-label={t("returns.columns.order")} className={table.number}>
                  <Link href={`/orders/${item.orderId}`}>{item.orderNumber}</Link>
                </td>
                <td data-label={t("returns.columns.client")}>{item.clientName}</td>
                <td data-label={t("returns.columns.status")}>
                  <ReturnStatus status={item.status} />
                  {item.net > 0 && <small>{t("common.money", { value: formatNumber(item.net) })}</small>}
                </td>
                <td data-label={t("returns.columns.reason")}>
                  {t(`returns.reasons.${item.reason}`)}
                  <small>{t("common.pieces", { value: formatNumber(item.quantity) })}</small>
                </td>
                {isAdmin && <td data-label={t("returns.columns.owner")}>{item.ownerName}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager path="/returns" page={list.page} pages={list.pages} params={params} />
    </>
  );
}
