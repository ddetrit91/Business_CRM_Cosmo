import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDay, formatNumber } from "@/components/format";
import { MapView } from "@/components/map/map-view";
import page from "@/components/page.module.css";
import { Empty, Scene } from "@/components/scene";
import table from "@/components/table.module.css";
import { addDays, today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { deliveryFilter, listDeliveries, type DeliveryCard } from "@/server/deliveries/queries";
import { listCouriers } from "@/server/orders/queries";
import { requireOffice } from "@/server/page";
import { AcceptButton } from "./accept-button";
import { DayPicker } from "./day-picker";
import styles from "./deliveries.module.css";
import { PlanButtons } from "./drawers";
import { formatInterval } from "./interval";
import { DeliveryStatus } from "./status-label";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("delivery"))("title") });

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const TONES = { assigned: "plan", in_transit: "moving", delivered: "done", returned: "problem", failed: "problem", cancelled: "problem" } as const;

export default async function DeliveriesPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const params = await searchParams;
  const filter = deliveryFilter.parse(params);
  const db = await getDb();
  const [t, common, plan, couriers] = await Promise.all([getTranslations("delivery"), getTranslations("common"), listDeliveries(db, actor, filter), listCouriers(db, actor)]);
  const isMap = params.view === "map";
  const viewLink = (view?: string) => {
    const query = new URLSearchParams({ day: filter.day, ...(filter.courier && { courier: filter.courier }), ...(view && { view }) });
    return `/deliveries?${query}`;
  };
  const routes = groupByCourier(plan.items);
  const onMap = plan.items.filter((item) => item.point);

  return (
    <>
      <header className={page.header}>
        <Scene name="deliveries" />
        <h1>{t("title")}</h1>
      </header>

      {plan.failed.length > 0 && (
        <section data-guide="back" className={styles.urgent}>
          <h2>{t("toAccept")}</h2>
          <p className={page.muted}>{t("toAcceptHint")}</p>
          <ul className={styles.rows}>
            {plan.failed.map((item) => (
              <li key={item.id}>
                <span>
                  <Link href={`/orders/${item.orderId}`}>{item.orderNumber}</Link>, {item.clientName}
                  <small>{[item.courierName, item.failReason && t(`reasons.${item.failReason}`), item.failComment].filter(Boolean).join(". ")}</small>
                </span>
                {item.canEdit && <AcceptButton deliveryId={item.id} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {plan.waiting.length > 0 && (
        <section data-guide="waiting" className={page.section}>
          <h2>{t("waiting")}</h2>
          <ul className={styles.rows}>
            {plan.waiting.map((order) => (
              <li key={order.id}>
                <span>
                  <Link href={`/orders/${order.id}`}>{order.number}</Link>, {order.clientName}
                  <small>{order.address}</small>
                </span>
                {order.canEdit && <PlanButtons orderId={order.id} couriers={couriers} day={filter.day} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={page.section}>
        <DayPicker day={filter.day} today={today()} previous={addDays(filter.day, -1)} next={addDays(filter.day, 1)} courier={filter.courier} couriers={couriers} />
        <nav data-guide="tabs" className={page.tabs} aria-label={t("title")}>
          <Link href={viewLink()} aria-current={isMap ? undefined : "page"}>{t("list")}</Link>
          <Link href={viewLink("map")} aria-current={isMap ? "page" : undefined}>{t("map")}</Link>
        </nav>
        {plan.items.length === 0 && <Empty scene="deliveries">{t("empty")}</Empty>}
        {plan.items.length > 0 && isMap && (
          <>
            {onMap.length === 0 ? (
              <p className={table.empty}>{t("noPoints")}</p>
            ) : (
              <MapView
                key={`${filter.day}-${filter.courier}`}
                hasLegend
                marks={onMap.map((item) => ({ id: item.id, point: item.point!, label: `${item.orderNumber}, ${item.clientName}`, href: `/orders/${item.orderId}`, tone: TONES[item.status] }))}
              />
            )}
            {onMap.length > 0 && onMap.length < plan.items.length && <p className={page.muted}>{t("withoutPoint", { count: plan.items.length - onMap.length })}</p>}
          </>
        )}
        {!isMap && (
          <div className={styles.routes}>
            {routes.map(({ courierId, name, items, done }) => (
              <section key={courierId} className={styles.route}>
                <header>
                  <h3>{name}</h3>
                  <span>{t("progress", { done, total: items.length })}</span>
                </header>
                <ol>
                  {items.map((item) => (
                    <li key={item.id} data-state={item.status}>
                      <p>
                        <strong>{formatInterval(t, item.plannedFrom, item.plannedTo) || t("anyTime")}</strong> <DeliveryStatus status={item.status} />
                        {item.isOverdue && <span className={table.bad}>{t("late", { day: formatDay(item.plannedOn) })}</span>}
                      </p>
                      <p>
                        <Link href={`/orders/${item.orderId}`}>{item.orderNumber}</Link>, {item.clientName}
                      </p>
                      <small>{[item.address, item.landmark].filter(Boolean).join(", ")}</small>
                      {item.toCollect > 0 && <small>{t("collect", { value: common("money", { value: formatNumber(item.toCollect) }) })}</small>}
                      {item.canEdit && item.status === "assigned" && <PlanButtons orderId={item.orderId} delivery={item} couriers={couriers} />}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function groupByCourier(items: DeliveryCard[]) {
  const routes = new Map<string, DeliveryCard[]>();
  for (const item of items) routes.set(item.courierId, [...(routes.get(item.courierId) ?? []), item]);
  return [...routes].map(([courierId, own]) => ({ courierId, name: own[0]!.courierName, items: own, done: own.filter((item) => item.status === "delivered").length }));
}
