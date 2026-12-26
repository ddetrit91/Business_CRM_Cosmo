import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDay, formatNumber } from "@/components/format";
import page from "@/components/page.module.css";
import { Empty, Scene } from "@/components/scene";
import { today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { courierDeliveries, type CourierDelivery } from "@/server/deliveries/queries";
import { requireCourier } from "@/server/page";
import { formatInterval } from "../deliveries/interval";
import { DeliveryStatus } from "../deliveries/status-label";
import styles from "./courier.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("courier"))("title") });

export default async function CourierPage() {
  const actor = await requireCourier();
  const [t, common, { open, finished, cash }] = await Promise.all([getTranslations("courier"), getTranslations("common"), courierDeliveries(await getDb(), actor)]);
  const day = today();
  const failed = open.filter((item) => item.status === "failed");
  const active = open.filter((item) => item.status !== "failed");
  // Незавершённое за прошлые дни остаётся в сегодняшнем списке. Товар в пути тоже нужен сегодня.
  const now = active.filter((item) => item.plannedOn <= day || item.status === "in_transit");
  const later = active.filter((item) => !now.includes(item));
  const doneToday = finished.filter((item) => item.status === "delivered" && item.finishedAt && formatDay(item.finishedAt) === formatDay(day)).length;
  const total = now.length + doneToday;

  return (
    <>
      <header className={styles.summary}>
        <div className={page.header}>
          <Scene name="deliveries" />
          <h1>{t("title")}</h1>
        </div>
        {total > 0 && (
          <>
            <div className={styles.tube} aria-hidden>
              <span style={{ width: `${(doneToday / total) * 100}%` }} />
            </div>
            <p>{t("left", { count: now.length })}</p>
          </>
        )}
        {cash > 0 && (
          <p data-guide="cash" className={styles.cash}>
            <span>{t("cash")}<small>{t("cashHint")}</small></span>
            <strong>{common("money", { value: formatNumber(cash) })}</strong>
          </p>
        )}
      </header>
      {failed.length > 0 && <Group title={t("goBack")} items={failed} />}
      {now.length === 0 ? <Empty scene="deliveries" className={styles.empty}>{t("empty")}</Empty> : <Group title={t("today")} items={now} />}
      {later.length > 0 && <Group title={t("later")} items={later} withDay />}
      {finished.length > 0 && (
        <details className={styles.finished}>
          <summary>{t("finished")} ({finished.length})</summary>
          <Group items={finished} withDay />
        </details>
      )}
    </>
  );
}

async function Group({ title, items, withDay }: { title?: string; items: CourierDelivery[]; withDay?: boolean }) {
  const [t, words, common] = await Promise.all([getTranslations("courier"), getTranslations("delivery"), getTranslations("common")]);
  return (
    <section className={styles.group}>
      {title && <h2>{title}</h2>}
      <ul>
        {items.map((item) => (
          <li key={item.id} data-state={item.status}>
            <Link href={`/courier/${item.id}`}>
              <span className={styles.when}>
                <strong>{[withDay && formatDay(item.finishedAt ?? item.plannedOn), !item.finishedAt && (formatInterval(words, item.plannedFrom, item.plannedTo) || words("anyTime"))].filter(Boolean).join(", ")}</strong>
                <DeliveryStatus status={item.status} />
              </span>
              <span className={styles.where}>{item.address ?? item.orderNumber}</span>
              <small>{[item.clientName, item.address && item.orderNumber].filter(Boolean).join(", ")}</small>
              {item.failReason && <small>{words(`reasons.${item.failReason}`)}</small>}
              {item.status === "assigned" && <small>{t("notPicked")}</small>}
              {item.toCollect > 0 && <span className={styles.collect}>{words("collect", { value: common("money", { value: formatNumber(item.toCollect) }) })}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
