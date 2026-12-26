import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatDay, formatNumber } from "@/components/format";
import table from "@/components/table.module.css";
import type { OrderRow } from "@/server/orders/queries";
import { PaymentLabel, StatusLabel } from "./status-label";

type Props = { items: OrderRow[]; showOwner?: boolean; showClient?: boolean };

export function OrderTable({ items, showOwner = false, showClient = true }: Props) {
  const t = useTranslations();
  return (
    <table className={table.table}>
      <thead>
        <tr>
          <th scope="col">{t("orders.columns.number")}</th>
          {showClient && <th scope="col">{t("orders.columns.client")}</th>}
          <th scope="col">{t("orders.columns.status")}</th>
          <th scope="col">{t("orders.columns.total")}</th>
          <th scope="col">{t("orders.columns.payment")}</th>
          {showOwner && <th scope="col">{t("orders.columns.owner")}</th>}
        </tr>
      </thead>
      <tbody>
        {items.map((order) => (
          <tr key={order.id}>
            <th scope="row" className={table.number}>
              <Link href={`/orders/${order.id}`}>{order.number}</Link>
              <small>{formatDay(order.createdAt)}</small>
            </th>
            {showClient && (
              <td data-label={t("orders.columns.client")}>
                {order.clientName}
                {order.salon && <small>{order.salon}</small>}
              </td>
            )}
            <td data-label={t("orders.columns.status")}><StatusLabel status={order.status} /></td>
            <td data-label={t("orders.columns.total")} className={table.number}>{t("common.money", { value: formatNumber(order.total) })}</td>
            <td data-label={t("orders.columns.payment")}><PaymentLabel payment={order.payment} /></td>
            {showOwner && <td data-label={t("orders.columns.owner")}>{order.ownerName}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
