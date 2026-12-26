import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { formatDay, formatNumber, localName } from "@/components/format";
import page from "@/components/page.module.css";
import { Scene } from "@/components/scene";
import { Change, Stat, Stats } from "@/components/stats";
import { toLocale } from "@/i18n/config";
import { getDb } from "@/server/db/client";
import { requireAdmin } from "@/server/page";
import { morningSummary } from "@/server/summary/service";
import styles from "./summary.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("summary"))("title") });

export default async function SummaryPage() {
  const actor = await requireAdmin();
  const [t, locale, { day, yesterday, sales, debts, late, ending }] = await Promise.all([getTranslations(), getLocale().then(toLocale), getDb().then((db) => morningSummary(db, actor))]);
  const money = (value: number) => t("common.money", { value: formatNumber(value) });
  const { current, previous } = sales;
  const days = new URLSearchParams({ from: yesterday, to: yesterday });
  const delivered = `/orders?state=delivered&${days}`;
  return (
    <>
      <header className={page.heading}>
        <Scene name="summary" />
        <h1>{t("summary.title")}</h1>
        <p>{t("summary.day", { day: formatDay(day) })}</p>
      </header>

      <section className={styles.lead}>
        <h2>{t("summary.revenue")}</h2>
        <p className={styles.revenue}>
          <Link href={delivered}>{money(current.revenue)}</Link>
          <Change now={current.revenue} before={previous.revenue} />
        </p>
        {current.deliveredOrders === 0 && <p className={page.muted}>{t("summary.empty")}</p>}
        <Stats>
          <Stat label={t("analytics.received")} value={current.received ?? 0} before={previous.received} href={`/finance?type=money&${days}`} />
          <Stat label={t("analytics.deliveredOrders")} value={current.deliveredOrders} before={previous.deliveredOrders} unit="count" href={delivered} />
          <Stat label={t("analytics.returnsLine", { count: current.returnsCount })} value={current.returns} before={previous.returns} href={`/returns?state=completed&${days}`} />
        </Stats>
      </section>

      <div className={styles.columns}>
        <Block title={t("summary.debts")} calm={debts.oldest.length === 0 && t("summary.debtsCalm")} more={{ href: "/finance/debts?state=overdue", label: t("summary.allDebts") }}
          stats={
            <>
              <Stat label={t("analytics.debt")} value={debts.total} href="/finance/debts" />
              <Stat label={t("analytics.overdue")} value={debts.overdue} href="/finance/debts?state=overdue" tone={debts.overdue > 0 ? "warn" : undefined} />
            </>
          }
        >
          {debts.oldest.map((row) => (
            <Row key={row.id} href={`/orders/${row.id}`} name={row.clientName} note={[row.number, row.deliveredAt && formatDay(row.deliveredAt)].filter(Boolean).join(", ")} value={money(row.remaining)} />
          ))}
        </Block>

        <Block title={t("summary.late")} calm={late.deliveries.length === 0 && t("summary.lateCalm")} more={{ href: "/deliveries", label: t("summary.allDeliveries") }}
          stats={
            <>
              <Stat label={t("summary.lateCount")} value={late.late} unit="count" href="/deliveries" tone={late.late > 0 ? "warn" : undefined} />
              <Stat label={t("summary.failedCount")} value={late.failed} unit="count" href="/deliveries" tone={late.failed > 0 ? "warn" : undefined} />
            </>
          }
        >
          {late.deliveries.map((row) => (
            <Row key={row.id} href={`/orders/${row.orderId}`} name={row.clientName} note={`${row.orderNumber}, ${row.courierName}`} value={row.status === "failed" ? t("summary.failed") : t("delivery.late", { day: formatDay(row.plannedOn) })} />
          ))}
        </Block>

        <Block title={t("summary.ending")} calm={ending.low === 0 && t(ending.lots.length === 0 ? "summary.lowCalm" : "summary.stockCalm")} more={{ href: "/inventory?state=low", label: t("summary.allLow") }}
          stats={<Stat label={t("analytics.lowStock")} value={ending.low} unit="count" href="/inventory?state=low" tone={ending.low > 0 ? "warn" : undefined} />}
        >
          {ending.products.map((row) => (
            <Row key={row.id} href={`/inventory/${row.id}`} name={localName(locale, row)} note={row.sku}
              value={t(row.available > 0 ? "summary.left" : "summary.out", { available: formatNumber(row.available), min: formatNumber(row.minStock) })}
            />
          ))}
        </Block>

        {ending.lots.length > 0 && (
          <Block title={t("summary.expiry")} calm={false} more={{ href: "/inventory/expiry", label: t("summary.allLots") }}
            stats={
              <>
                <Stat label={t("analytics.expiring")} value={ending.expiring} unit="count" href="/inventory/expiry?state=expiring" tone={ending.expiring > 0 ? "warn" : undefined} />
                <Stat label={t("analytics.expired")} value={ending.expired} unit="count" href="/inventory/expiry?state=expired" tone={ending.expired > 0 ? "warn" : undefined} />
              </>
            }
          >
            {ending.lots.map((row) => (
              <Row key={row.id} href={`/inventory/${row.productId}`} name={localName(locale, row)} note={t("common.pieces", { value: formatNumber(row.remaining) })}
                value={row.expiresOn && t(row.state === "expired" ? "summary.since" : "summary.until", { day: formatDay(row.expiresOn) })}
              />
            ))}
          </Block>
        )}
      </div>
    </>
  );
}

type BlockProps = { title: string; stats: ReactNode; calm: string | false; more: { href: string; label: string }; children: ReactNode };

function Block({ title, stats, calm, more, children }: BlockProps) {
  return (
    <section className={styles.block}>
      <h2>{title}</h2>
      <Stats>{stats}</Stats>
      {calm ? (
        <p className={page.muted}>{calm}</p>
      ) : (
        <>
          <ul className={styles.rows}>{children}</ul>
          <Link href={more.href}>{more.label}</Link>
        </>
      )}
    </section>
  );
}

const Row = ({ href, name, note, value }: { href: string; name: string; note: string; value: ReactNode }) => (
  <li>
    <Link href={href}>
      <span>
        {name}
        <small>{note}</small>
      </span>
      <strong>{value}</strong>
    </Link>
  </li>
);
