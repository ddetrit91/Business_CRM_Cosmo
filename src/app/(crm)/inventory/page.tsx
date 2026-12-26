import { PackagePlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Flask } from "@/components/flask";
import { formatDay, formatNumber, localName } from "@/components/format";
import { ListFilters } from "@/components/list-filters";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { Empty } from "@/components/scene";
import styles from "@/components/table.module.css";
import { listCategories, listProducts, productFilter } from "@/server/catalog/service";
import { getDb } from "@/server/db/client";
import { requireOffice } from "@/server/page";
import { getSettings } from "@/server/settings/service";
import { CategoriesButton } from "./categories-button";
import own from "./inventory.module.css";
import { ProductButton } from "./product-button";
import { InventoryHeader } from "./tabs";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("inventory"))("title") });

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function InventoryPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const isAdmin = actor.role === "admin";
  const params = await searchParams;
  const db = await getDb();
  const [t, locale, list, categories, { expiryTracking }] = await Promise.all([
    getTranslations(),
    getLocale(),
    listProducts(db, actor, productFilter.parse(params)),
    listCategories(db, actor),
    getSettings(db),
  ]);
  const isFiltered = Boolean(params.q || params.category || params.state);

  return (
    <>
      <InventoryHeader current="catalog" isAdmin={isAdmin}>
        {isAdmin && (
          <>
            <CategoriesButton categories={categories} />
            <ProductButton categories={categories} />
            <Link href="/inventory/receipts/new" className="button primary">
              <PackagePlus size={18} aria-hidden /> {t("inventory.receiptAdd")}
            </Link>
          </>
        )}
      </InventoryHeader>
      <ListFilters
        search={t("inventory.search")}
        selects={[
          {
            name: "category",
            label: t("inventory.category"),
            fallback: "",
            options: [{ value: "", label: t("common.all") }, ...categories.map((item) => ({ value: item.id, label: localName(locale, item) }))],
          },
          {
            name: "state",
            label: t("inventory.state"),
            fallback: "active",
            options: (["active", "low", "archived"] as const).map((value) => ({ value, label: t(`inventory.states.${value}`) })),
          },
        ]}
      />
      {list.items.length === 0 ? (
        <Empty scene={isFiltered ? "nothing" : "inventory"}>{t(isFiltered ? "inventory.empty" : "inventory.emptyCatalog")}</Empty>
      ) : (
        <div className={page.section}>
          <p className={page.muted}>{t("inventory.gaugeHint")}</p>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t("inventory.columns.product")}</th>
                <th scope="col">{t("inventory.columns.available")}</th>
                {expiryTracking && <th scope="col">{t("inventory.columns.expiry")}</th>}
                <th scope="col">{t("inventory.columns.price")}</th>
                {isAdmin && <th scope="col">{t("inventory.columns.cost")}</th>}
              </tr>
            </thead>
            <tbody>
              {list.items.map((item) => (
                <tr key={item.id}>
                  <th scope="row">
                    <div className={own.product}>
                      <Flask {...item} />
                      <div>
                        <Link href={`/inventory/${item.id}`}>{localName(locale, item)}</Link>
                        <small>{item.sku}, {locale === "ru" ? item.categoryRu : item.categoryUz}</small>
                      </div>
                    </div>
                  </th>
                  <td data-label={t("inventory.columns.available")} className={styles.number}>
                    <span className={item.available <= item.minStock ? own.low : undefined}>
                      {item.available === 0 ? t("inventory.level.out") : t("common.pieces", { value: formatNumber(item.available) })}
                    </span>
                    {item.onHand !== item.available && <small>{t("inventory.onHandShort", { value: formatNumber(item.onHand) })}</small>}
                    {item.reserved > 0 && <small>{t("inventory.reservedShort", { value: formatNumber(item.reserved) })}</small>}
                    {item.inTransit > 0 && <small>{t("inventory.inTransitShort", { value: formatNumber(item.inTransit) })}</small>}
                  </td>
                  {expiryTracking && (
                    <td data-label={t("inventory.columns.expiry")} className={styles.number}>
                      {item.nearestExpiry ? formatDay(item.nearestExpiry) : t("inventory.noExpiry")}
                    </td>
                  )}
                  <td data-label={t("inventory.columns.price")} className={styles.number}>
                    {t("common.money", { value: formatNumber(item.salePrice) })}
                  </td>
                  {item.averageCost !== undefined && (
                    <td data-label={t("inventory.columns.cost")} className={styles.number}>
                      {t("common.money", { value: formatNumber(item.averageCost) })}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager path="/inventory" page={list.page} pages={list.pages} params={params} />
    </>
  );
}
