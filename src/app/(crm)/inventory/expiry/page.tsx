import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { formatNumber, localName } from "@/components/format";
import { ListFilters } from "@/components/list-filters";
import page from "@/components/page.module.css";
import { Empty } from "@/components/scene";
import table from "@/components/table.module.css";
import { today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { requireOffice } from "@/server/page";
import { getSettings } from "@/server/settings/service";
import { listLots, lotFilter } from "@/server/stock/service";
import { ExpiryLabel } from "../expiry-label";
import { LotActions } from "../lot-actions";
import { InventoryHeader } from "../tabs";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("inventory"))("tabs.expiry") });

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function ExpiryPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const isAdmin = actor.role === "admin";
  const { state = "attention" } = await searchParams;
  const db = await getDb();
  const [t, locale, settings, lots] = await Promise.all([
    getTranslations(),
    getLocale(),
    getSettings(db),
    listLots(db, actor, lotFilter.parse({ state })),
  ]);

  return (
    <>
      <InventoryHeader current="expiry" isAdmin={isAdmin} />
      {!settings.expiryTracking ? (
        <Empty scene="inventory">{t("inventory.expiryOff")}</Empty>
      ) : (
        <>
          <p className={page.muted}>{t("inventory.expiryIntro")}</p>
          <ListFilters
            selects={[
              {
                name: "state",
                label: t("inventory.state"),
                fallback: "attention",
                options: (["attention", "expired", "expiring", "all"] as const).map((value) => ({ value, label: t(`inventory.expiryStates.${value}`) })),
              },
            ]}
          />
          {lots.length === 0 ? (
            <Empty scene="inventory">{t("inventory.expiryEmpty")}</Empty>
          ) : (
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">{t("inventory.columns.product")}</th>
                  <th scope="col">{t("inventory.lotColumns.expires")}</th>
                  <th scope="col">{t("inventory.lotColumns.remaining")}</th>
                  <th scope="col">{t("inventory.lotColumns.lot")}</th>
                  {isAdmin && <th scope="col"><span className={table.hidden}>{t("common.edit")}</span></th>}
                </tr>
              </thead>
              <tbody>
                {lots.map((lot) => (
                  <tr key={lot.id}>
                    <th scope="row">
                      <Link href={`/inventory/${lot.productId}`}>{localName(locale, lot)}</Link>
                      <small>{lot.sku}</small>
                    </th>
                    <td data-label={t("inventory.lotColumns.expires")}><ExpiryLabel lot={lot} today={today()} /></td>
                    <td data-label={t("inventory.lotColumns.remaining")} className={table.number}>{t("common.pieces", { value: formatNumber(lot.remaining) })}</td>
                    <td data-label={t("inventory.lotColumns.lot")}>{lot.lotNumber ?? t("inventory.noLotNumber")}</td>
                    {isAdmin && <td className={table.actions}><LotActions lot={lot} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
