import { ArrowLeft, Navigation, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDateTime, formatDay, formatNumber, formatPhone, localName } from "@/components/format";
import page from "@/components/page.module.css";
import { toLocale } from "@/i18n/config";
import { getDb } from "@/server/db/client";
import { getCourierDelivery } from "@/server/deliveries/queries";
import { AppError } from "@/server/errors";
import { requireCourier } from "@/server/page";
import { formatInterval } from "../../deliveries/interval";
import { DeliveryPhotos } from "../../deliveries/photos";
import { DeliveryStatus } from "../../deliveries/status-label";
import styles from "../courier.module.css";
import { Place } from "./place";
import { ResultPanel } from "./result-panel";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("courier"))("title") });

export default async function CourierDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireCourier();
  const delivery = await getCourierDelivery(await getDb(), actor, (await params).id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const [t, words, common, locale] = await Promise.all([getTranslations("courier"), getTranslations("delivery"), getTranslations("common"), getLocale().then(toLocale)]);
  const { status, point } = delivery;
  const isOpen = status === "assigned" || status === "in_transit";

  return (
    <>
      <header className={styles.head}>
        <Link href="/courier" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("title")}
        </Link>
        <p className={styles.when}>
          <strong>{delivery.orderNumber}</strong>
          <DeliveryStatus status={status} />
        </p>
        {delivery.address ? <h1>{delivery.address}</h1> : <h1>{delivery.orderNumber}</h1>}
        {delivery.landmark && <p className={page.muted}>{delivery.landmark}</p>}
        <p>
          {delivery.finishedAt ? formatDateTime(delivery.finishedAt) : [formatDay(delivery.plannedOn), formatInterval(words, delivery.plannedFrom, delivery.plannedTo)].filter(Boolean).join(", ")}
        </p>
        {delivery.failReason && <p>{[words(`reasons.${delivery.failReason}`), delivery.failComment].filter(Boolean).join(". ")}</p>}
        {!delivery.clientName && <p className={page.muted}>{t("hidden")}</p>}
      </header>

      {delivery.phone && (
        <section data-guide="contact" className={styles.contact}>
          <p>
            {delivery.clientName}
            <small>{formatPhone(delivery.phone)}</small>
          </p>
          <div className={styles.big}>
            <a href={`tel:${delivery.phone}`} className="button">
              <Phone size={20} aria-hidden /> {t("call")}
            </a>
            {point && (
              <a href={`https://yandex.uz/maps/?rtext=~${point.latitude},${point.longitude}&rtt=auto`} target="_blank" rel="noreferrer" className="button">
                <Navigation size={20} aria-hidden /> {t("route")}
              </a>
            )}
          </div>
          {point && <small>{t("routeHint")}</small>}
          {point && <Place point={point} label={delivery.address ?? delivery.orderNumber} />}
        </section>
      )}

      {delivery.note && (
        <section className={styles.note}>
          <h2>{t("note")}</h2>
          <p>{delivery.note}</p>
        </section>
      )}

      {delivery.items.length > 0 && <section className={styles.goods}>
        <h2>{t("items")}</h2>
        <ul>
          {delivery.items.map((item) => (
            <li key={item.id}>
              <span>{localName(locale, item)}</span>
              <strong>{common("pieces", { value: formatNumber(item.quantity) })}</strong>
            </li>
          ))}
        </ul>
      </section>}

      {isOpen && (
        <p data-guide="collect" className={styles.money}>
          <span>{t(delivery.toCollect > 0 ? "collect" : "nothingToCollect")}</span>
          {delivery.toCollect > 0 && <strong>{common("money", { value: formatNumber(delivery.toCollect) })}</strong>}
        </p>
      )}
      {delivery.photos.length > 0 && <DeliveryPhotos ids={delivery.photos} />}
      {status === "assigned" && (
        <p className={page.muted}>
          {t("notPicked")}. {t("notPickedHint")}
        </p>
      )}
      {status === "failed" && <p className={page.muted}>{t("goBack")}</p>}
      {status === "in_transit" && <ResultPanel deliveryId={delivery.id} orderNumber={delivery.orderNumber} toCollect={delivery.toCollect} uploaded={delivery.photos.length} />}
    </>
  );
}
