import { ArrowLeft, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ReceiptLink } from "@/components/receipt-link";
import { formatDateTime, formatDay, formatNumber, formatPhone, formatSigned, localName } from "@/components/format";
import page from "@/components/page.module.css";
import table from "@/components/table.module.css";
import { toLocale } from "@/i18n/config";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { CalendarButton } from "@/components/calendar-button";
import { calendarDraft } from "@/server/calendar/service";
import { getOrder, listCouriers, pickList } from "@/server/orders/queries";
import { requireOffice } from "@/server/page";
import { Attempts } from "../../deliveries/attempts";
import { PlanButtons } from "../../deliveries/drawers";
import { RequestReturnButton } from "../../returns/drawers";
import { ReturnStatus } from "../../returns/status-label";
import styles from "../orders.module.css";
import { PaymentLabel, StatusLabel } from "../status-label";
import { MoneyButtons, OrderActions, ReverseButton } from "./actions";
import { EventFeed } from "./event-feed";
import { OrderFlow } from "./flow";
import { OnlinePayments } from "./online";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("orders"))("orderTitle") });

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOffice();
  const isAdmin = actor.role === "admin";
  const db = await getDb();
  const order = await getOrder(db, actor, (await params).id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const isStored = order.status === "confirmed" || order.status === "packing";
  const [t, locale, couriers, picks] = await Promise.all([
    getTranslations(),
    getLocale().then(toLocale),
    order.canEdit && isStored ? listCouriers(db, actor) : [],
    isStored ? pickList(db, actor, order.id) : [],
  ]);
  const trip = order.canEdit ? order.deliveries.find((item) => item.status === "assigned" || item.status === "in_transit") : undefined;
  const calendar = trip ? await calendarDraft(db, { kind: "delivery", id: trip.id }, { day: trip.plannedOn, from: trip.plannedFrom, to: trip.plannedTo }) : null;
  const money = (value: number) => t("common.money", { value: formatNumber(value) });
  const bought = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const returned = order.items.reduce((sum, item) => sum + item.returned, 0);
  const isStuck = order.status === "shipping" && order.deliveries[0]?.status === "failed";
  const goods = ({ draft: null, cancelled: null, confirmed: "reserved", packing: "reserved", shipping: isStuck ? "stuck" : "inTransit", delivered: returned === 0 ? "sold" : returned < bought ? "partlyReturned" : "returned" } as const)[order.status];
  const moves = order.transactions.filter((row) => row.paidDelta !== 0);

  return (
    <>
      <header className={page.heading}>
        <Link href="/orders" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("orders.title")}
        </Link>
        <div className={page.header}>
          <h1>{order.number}</h1>
          <div data-guide="actions" className={page.actions}>
            <OrderActions order={order} isAdmin={isAdmin} couriers={couriers} picks={picks} />
          </div>
        </div>
        <p>
          <StatusLabel status={order.status} /> {t("orders.createdLine", { date: formatDay(order.createdAt), name: order.ownerName })}
        </p>
        {order.cancelReason && <p>{t("orders.cancelledBecause", { reason: order.cancelReason })}</p>}
      </header>
      <OrderFlow status={order.status} />

      <div className={styles.columns}>
        <div>
          <section className={page.section}>
            <h2>{t("orders.items")}</h2>
            {goods && <p className={page.muted}>{t(`orders.goods.${goods}`, { returned, bought })}</p>}
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">{t("orders.product")}</th>
                  <th scope="col">{t("orders.quantityShort")}</th>
                  <th scope="col">{t("orders.price")}</th>
                  <th scope="col">{t("orders.sum")}</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <th scope="row">
                      <Link href={`/inventory/${item.productId}`}>{localName(locale, item)}</Link>
                      <small>{item.sku}</small>
                    </th>
                    <td data-label={t("orders.quantityShort")} className={table.number}>
                      {t("common.pieces", { value: formatNumber(item.quantity) })}
                      {item.returned > 0 && <small>{t("returns.returnedCount", { count: item.returned })}</small>}
                      {order.status === "draft" && item.quantity > item.available && <small className={styles.short}>{t("orders.onlyAvailable", { value: item.available })}</small>}
                    </td>
                    <td data-label={t("orders.price")} className={table.number}>{formatNumber(item.unitPrice)}</td>
                    <td data-label={t("orders.sum")} className={table.number}>{money(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className={styles.sums}>
              <div><dt>{t("orders.itemsTotal")}</dt><dd>{money(order.itemsTotal)}</dd></div>
              {order.discountAmount > 0 && <div><dt>{t("orders.discountLine")}</dt><dd>−{money(order.discountAmount)}</dd></div>}
              {order.bonusSpent > 0 && <div><dt>{t("orders.bonusSpent")}</dt><dd>−{money(order.bonusSpent)}</dd></div>}
              {order.deliveryFee > 0 && <div><dt>{t("orders.delivery")}</dt><dd>{money(order.deliveryFee)}</dd></div>}
              <div className={styles.grand}><dt>{t(order.credited > 0 ? "orders.chargedFirst" : "orders.total")}</dt><dd>{money(order.total)}</dd></div>
              {order.cost !== undefined && <div><dt>{t("orders.cost")}</dt><dd>{money(order.cost)}</dd></div>}
              {order.profit !== undefined && <div><dt>{t("orders.profit")}</dt><dd>{money(order.profit)}</dd></div>}
            </dl>
          </section>
          <section className={page.section}>
            <h2>{t("orders.history")}</h2>
            <EventFeed order={order} />
          </section>
        </div>

        <div>
          <section data-guide="payment" className={`${page.section} ${styles.money}`}>
            <div className={page.sectionHead}>
              <h2>{t("orders.payment")}</h2>
              {order.payment && <PaymentLabel payment={order.payment} />}
            </div>
            <p className={styles.remaining}>
              <strong>{money(Math.abs(order.payment ? order.remaining : order.total))}</strong>
              <span>{t(order.remaining < 0 ? "orders.toRefund" : "orders.toPay")}</span>
            </p>
            <p className={page.muted}>{t(`orders.plans.${order.paymentPlan}`)}</p>
            {order.credited > 0 && (
              <dl className={styles.sums}>
                <div><dt>{t("orders.chargedFirst")}</dt><dd>{money(order.charged + order.credited)}</dd></div>
                <div><dt>{t("orders.creditedBack")}</dt><dd>−{money(order.credited)}</dd></div>
                <div><dt>{t("orders.receivedTotal")}</dt><dd>{money(order.received)}</dd></div>
              </dl>
            )}
            {moves.length > 0 && (
              <ul className={styles.moves}>
                {moves.map((row) => (
                  <li key={row.id}>
                    <strong className={row.paidDelta < 0 ? styles.minus : styles.plus}>{formatSigned(row.paidDelta)}</strong>
                    <span>
                      {t(`finance.types.${row.type}`)}
                      {row.method && <small>{t(`orders.methods.${row.method}`)}{row.withCourier && `, ${t("finance.withCourier")}`}</small>}
                      <small>{formatDateTime(row.createdAt)}, {row.actorName}</small>
                      {row.comment && <small>{row.comment}</small>}
                      {row.type === "payment" && <ReceiptLink paymentId={row.id} />}
                    </span>
                    {isAdmin && (row.type === "payment" || row.type === "refund") && row.method !== "online" && !row.isReversed && <ReverseButton transactionId={row.id} />}
                  </li>
                ))}
              </ul>
            )}
            <OnlinePayments order={order} />
            <MoneyButtons order={order} isAdmin={isAdmin} />
            {order.bonusAccrued > 0 && <p className={page.muted}>{t("orders.accrued", { value: formatNumber(order.bonusAccrued) })}</p>}
          </section>

          {(order.canReturn || order.returns.length > 0) && (
            <section className={page.section}>
              <h2>{t("returns.title")}</h2>
              {order.returns.length > 0 && (
                <ul className={styles.moves}>
                  {order.returns.map((item) => (
                    <li key={item.id}>
                      <Link href={`/returns/${item.id}`}>{item.number}</Link>
                      <span>
                        <ReturnStatus status={item.status} />
                        {item.net > 0 && <small>{money(item.net)}</small>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {order.canReturn && <RequestReturnButton order={order} />}
            </section>
          )}

          <section className={page.section}>
            <h2>{t("orders.client")}</h2>
            <p>
              {order.client.money ? <Link href={`/clients/${order.client.id}`}>{order.client.fullName}</Link> : order.client.fullName}
              {order.client.salon && <small className={styles.block}>{order.client.salon}</small>}
            </p>
            <a href={`tel:${order.client.phone}`} className={styles.phone}>
              <Phone size={17} aria-hidden /> {formatPhone(order.client.phone)}
            </a>
            {order.client.money && (
              <p className={page.muted}>
                {t("orders.clientMoney", {
                  debt: formatNumber(order.client.money.debt),
                  limit: formatNumber(order.client.money.creditLimit),
                  bonuses: formatNumber(order.client.money.bonuses),
                })}
              </p>
            )}
          </section>

          <section data-guide="delivery" className={page.section}>
            <h2>{t("orders.delivery")}</h2>
            <p>
              {order.address ?? t("orders.noAddress")}
              {order.landmark && <small className={styles.block}>{order.landmark}</small>}
            </p>
            {order.comment && <p className={styles.comment}>{order.comment}</p>}
            <Attempts deliveries={order.deliveries} />
            {order.canEdit && isStored && <PlanButtons orderId={order.id} delivery={order.deliveries.find((item) => item.status === "assigned")} couriers={couriers} />}
            {calendar && <CalendarButton key={JSON.stringify(calendar)} draft={calendar} title={t("calendar.deliveryEvent", { number: order.number })} />}
          </section>
        </div>
      </div>
    </>
  );
}
