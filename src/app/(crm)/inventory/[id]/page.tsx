import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { Flask } from "@/components/flask";
import { formatDateTime, formatDay, formatNumber, localName } from "@/components/format";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import table from "@/components/table.module.css";
import { getProduct, listCategories } from "@/server/catalog/service";
import { today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { requireOffice } from "@/server/page";
import { listLots, listMovements, movementFilter } from "@/server/stock/service";
import { ExpiryLabel } from "../expiry-label";
import styles from "../inventory.module.css";
import { LotActions } from "../lot-actions";
import { MovementList } from "../movement-list";
import { ProductButton } from "../product-button";
import { ProductPhotos } from "./product-photos";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("inventory"))("product") });

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> };

export default async function ProductPage({ params, searchParams }: Props) {
  const actor = await requireOffice();
  const isAdmin = actor.role === "admin";
  const { id } = await params;
  const db = await getDb();
  const product = await getProduct(db, actor, id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const query = await searchParams;
  const showsEmpty = isAdmin && query.lots === "all";
  const [t, locale, lots, movements, categories] = await Promise.all([
    getTranslations(),
    getLocale(),
    listLots(db, actor, { product: product.id, state: "all", empty: showsEmpty ? "1" : undefined }),
    listMovements(db, actor, product.id, movementFilter.parse(query)),
    listCategories(db, actor),
  ]);
  const name = localName(locale, product);
  const isLow = product.available <= product.minStock;
  const level = product.available === 0 ? "out" : isLow ? "low" : "ok";
  const sum = (value: number) => t("common.money", { value: formatNumber(value) });
  const isArchived = product.status === "archived";

  return (
    <>
      <header className={page.heading}>
        <Link href="/inventory" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("inventory.tabs.catalog")}
        </Link>
        <div className={page.header}>
          <h1>{name}</h1>
          {isAdmin && (
            <div className={page.actions}>
              <ProductButton product={product} categories={categories} />
              {isArchived ? (
                <ActionButton path={`/products/${product.id}`} body={{ status: "active" }} done={t("inventory.restored")}>{t("common.restore")}</ActionButton>
              ) : (
                product.onHand + product.inTransit === 0 && (
                  <ActionButton path={`/products/${product.id}`} body={{ status: "archived" }} done={t("inventory.archived")}>{t("common.archive")}</ActionButton>
                )
              )}
            </div>
          )}
        </div>
        <p>
          {product.sku}, {locale === "ru" ? product.categoryRu : product.categoryUz}{" "}
          {isArchived && <span className={table.quiet}>{t("common.inArchive")}</span>}
        </p>
      </header>

      <div className={styles.overview}>
        <section data-guide="level" className={styles.stock}>
          <Flask {...product} size={104} />
          <dl>
            <div className={styles.main}>
              <dt>
                <i className={`${styles.dot} ${isLow ? styles.dotLow : styles.dotAvailable}`} /> {t("inventory.available")}
              </dt>
              <dd>{formatNumber(product.available)}</dd>
              <dd className={level === "ok" ? undefined : styles.low} style={{ font: "inherit" }}>{t(`inventory.level.${level}`)}</dd>
            </div>
            <div>
              <dt><i className={`${styles.dot} ${styles.dotReserved}`} /> {t("inventory.reserved")}</dt>
              <dd>{formatNumber(product.reserved)}</dd>
            </div>
            {product.expired > 0 && (
              <div>
                <dt><i className={`${styles.dot} ${styles.dotExpired}`} /> {t("inventory.expiredStock")}</dt>
                <dd>{formatNumber(product.expired)}</dd>
              </div>
            )}
            <div>
              <dt>{t("inventory.onHand")}</dt>
              <dd>{formatNumber(product.onHand)}</dd>
            </div>
            <div>
              <dt>{t("inventory.inTransit")}</dt>
              <dd>{formatNumber(product.inTransit)}</dd>
            </div>
            <div className={styles.owned}>
              <dt>{t("inventory.owned")}</dt>
              <dd>{formatNumber(product.onHand + product.inTransit)}</dd>
            </div>
            <div>
              <dt>{t("inventory.sold")}</dt>
              <dd>{formatNumber(product.sold)}</dd>
            </div>
            <div>
              <dt><i className={`${styles.dot} ${styles.dotMark}`} /> {t("inventory.minimum")}</dt>
              <dd>{formatNumber(product.minStock)}</dd>
            </div>
          </dl>
        </section>
        <section className={styles.facts}>
          <dl>
            <div>
              <dt>{t("inventory.price")}</dt>
              <dd>{sum(product.salePrice)}</dd>
            </div>
            {product.averageCost !== undefined && (
              <div>
                <dt>{t("inventory.cost")}</dt>
                <dd>
                  {sum(product.averageCost)}
                  <small>{t("inventory.costHint")}</small>
                </dd>
              </div>
            )}
          </dl>
          <p className={product.description ? undefined : page.muted}>{product.description ?? t("inventory.noDescription")}</p>
        </section>
      </div>

      <section className={page.section}>
        <div className={page.sectionHead}>
          <h2>{t("inventory.lots")}</h2>
          {product.expiryTracking && lots.length > 1 && <p className={page.muted}>{t("inventory.lotOrder")}</p>}
        </div>
        {lots.length === 0 ? (
          <p className={page.muted}>{t("inventory.noLots")}</p>
        ) : (
          <table className={table.table}>
            <thead>
              <tr>
                <th scope="col">{t("inventory.lotColumns.lot")}</th>
                {product.expiryTracking && <th scope="col">{t("inventory.lotColumns.expires")}</th>}
                <th scope="col">{t("inventory.lotColumns.remaining")}</th>
                <th scope="col">{t("inventory.lotColumns.receipt")}</th>
                {isAdmin && <th scope="col">{t("inventory.lotColumns.unitCost")}</th>}
                {isAdmin && <th scope="col"><span className={table.hidden}>{t("common.edit")}</span></th>}
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => (
                <tr key={lot.id}>
                  <th scope="row">{lot.lotNumber ?? t("inventory.noLotNumber")}</th>
                  {product.expiryTracking && (
                    <td data-label={t("inventory.lotColumns.expires")}><ExpiryLabel lot={lot} today={today()} /></td>
                  )}
                  <td data-label={t("inventory.lotColumns.remaining")} className={table.number}>{t("common.pieces", { value: formatNumber(lot.remaining) })}</td>
                  <td data-label={t("inventory.lotColumns.receipt")} className={table.number}>
                    <span>{formatDay(lot.receivedOn)}</span>
                    <small>{lot.receiptNumber}</small>
                  </td>
                  {lot.unitCost !== undefined && <td data-label={t("inventory.lotColumns.unitCost")} className={table.number}>{sum(lot.unitCost)}</td>}
                  {isAdmin && <td className={table.actions}><LotActions lot={lot} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {isAdmin && (
          <Link href={showsEmpty ? `/inventory/${product.id}` : `/inventory/${product.id}?lots=all`} scroll={false} className={page.back}>
            {t(showsEmpty ? "inventory.hideEmpty" : "inventory.showEmpty")}
          </Link>
        )}
      </section>

      <section className={page.section}>
        <h2>{t("inventory.photos")}</h2>
        <ProductPhotos productId={product.id} name={name} images={product.images} canEdit={isAdmin} />
      </section>

      <section className={page.section}>
        <h2>{t("inventory.movements")}</h2>
        {movements.items.length === 0 ? <p className={page.muted}>{t("inventory.noMovements")}</p> : <MovementList items={movements.items} />}
        <Pager path={`/inventory/${product.id}`} page={movements.page} pages={movements.pages} byTime />
      </section>

      <section className={page.section}>
        <h2>{t("inventory.priceHistory")}</h2>
        <ul className={styles.prices}>
          {product.prices.map((price) => (
            <li key={price.id}>
              <span>
                {price.oldPrice === null ? t("inventory.priceSet") : <del>{sum(price.oldPrice)}</del>} {sum(price.newPrice)}
              </span>
              <span>{formatDateTime(price.createdAt)}, {price.actorName}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
