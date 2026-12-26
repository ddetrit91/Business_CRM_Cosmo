import { PackagePlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDay, formatNumber, localName } from "@/components/format";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { Empty } from "@/components/scene";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { requireAdmin } from "@/server/page";
import { listReceipts, movementFilter } from "@/server/stock/service";
import styles from "../inventory.module.css";
import { InventoryHeader } from "../tabs";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("inventory"))("tabs.receipts") });

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function ReceiptsPage({ searchParams }: Props) {
  const actor = await requireAdmin();
  const [t, locale, list] = await Promise.all([
    getTranslations(),
    getLocale(),
    listReceipts(await getDb(), actor, movementFilter.parse(await searchParams)),
  ]);
  const sum = (value: number) => t("common.money", { value: formatNumber(value) });
  return (
    <>
      <InventoryHeader current="receipts" isAdmin>
        <Link href="/inventory/receipts/new" className="button primary">
          <PackagePlus size={18} aria-hidden /> {t("inventory.receiptAdd")}
        </Link>
      </InventoryHeader>
      {list.items.length === 0 ? (
        <Empty scene="inventory">{t("inventory.receiptsEmpty")}</Empty>
      ) : (
        <div className={styles.receipts}>
          {list.items.map((receipt) => (
            <details key={receipt.id}>
              <summary>
                <strong>{receipt.number}</strong>
                <span>{formatDay(receipt.receivedOn)}</span>
                <span className={page.muted}>
                  {t("inventory.receiptLines", { count: receipt.lines.length })}, {t("common.pieces", { value: formatNumber(receipt.quantity) })}
                </span>
                <span>{sum(receipt.total)}</span>
              </summary>
              <div className={styles.receiptBody}>
                <p className={page.muted}>
                  {receipt.actorName}
                  {receipt.comment && `. ${receipt.comment}`}
                </p>
                <table className={table.table}>
                  <thead>
                    <tr>
                      <th scope="col">{t("inventory.product")}</th>
                      <th scope="col">{t("inventory.quantity")}</th>
                      <th scope="col">{t("inventory.lotColumns.unitCost")}</th>
                      <th scope="col">{t("inventory.expiresOn")}</th>
                      <th scope="col">{t("inventory.lotColumns.lot")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipt.lines.map((line) => (
                      <tr key={line.id}>
                        <th scope="row">
                          {localName(locale, line)}
                          <small>{line.sku}</small>
                        </th>
                        <td data-label={t("inventory.quantity")} className={table.number}>{formatNumber(line.quantity)}</td>
                        <td data-label={t("inventory.lotColumns.unitCost")} className={table.number}>{sum(line.unitCost)}</td>
                        <td data-label={t("inventory.expiresOn")} className={table.number}>{line.expiresOn ? formatDay(line.expiresOn) : t("inventory.noExpiry")}</td>
                        <td data-label={t("inventory.lotColumns.lot")}>{line.lotNumber ?? t("inventory.noLotNumber")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
        </div>
      )}
      <Pager path="/inventory/receipts" page={list.page} pages={list.pages} byTime />
    </>
  );
}
