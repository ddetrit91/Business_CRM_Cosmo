import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { cache, type ReactNode } from "react";
import { auditName } from "@/components/audit-name";
import { ColumnChart } from "@/components/column-chart";
import { ExportButton } from "@/components/export-button";
import { formatDateTime, formatDay, formatNumber, localName } from "@/components/format";
import page from "@/components/page.module.css";
import { formatRange, PeriodPicker, periodParams } from "@/components/period-picker";
import { RollingNumber } from "@/components/rolling-number";
import { Scene } from "@/components/scene";
import { ShelfPanel } from "@/components/shelf";
import { Bar, Change, Stat, Stats } from "@/components/stats";
import { toLocale } from "@/i18n/config";
import { currentDesign } from "@/i18n/design";
import { periodFilter, resolvePeriod, type Period } from "@/server/analytics/period";
import { analyticsSummary, productMix, stockReport } from "@/server/analytics/service";
import { listAudit } from "@/server/audit/service";
import type { Actor } from "@/server/auth/actor";
import { listProducts } from "@/server/catalog/service";
import { clientSummary } from "@/server/clients/service";
import { getDb } from "@/server/db/client";
import { isCourier } from "@/server/deliveries/access";
import { deliverySummary } from "@/server/deliveries/queries";
import { financeSummary } from "@/server/finance/service";
import { orderSummary } from "@/server/orders/queries";
import { requireActor } from "@/server/page";
import { returnSummary } from "@/server/returns/queries";
import { listLots } from "@/server/stock/service";
import styles from "./home.module.css";
import { ProductMix } from "./product-mix";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function HomePage({ searchParams }: Props) {
  const actor = await requireActor();
  if (isCourier(actor)) redirect("/courier");
  const period = periodFilter.parse(await searchParams);
  const t = await getTranslations();
  const isNew = (await currentDesign()) === "new";
  return (
    <>
      <header className={styles.intro}>
        <div className={page.header}>
          <h1>{t("home.greeting", { name: actor.fullName })}</h1>
          <div className={page.actions}>
            {actor.role === "admin" && <Link href="/summary" className="button">{t("summary.title")}</Link>}
            <ExportButton report="summary" params={periodParams(period)} />
          </div>
        </div>
        <PeriodPicker path="/" period={period} />
      </header>
      <Sales actor={actor} period={period} isNew={isNew}>
        {isNew && <Tiles actor={actor} />}
      </Sales>
      <div className={styles.columns}>
        <Attention actor={actor} />
        <Orders actor={actor} period={period} />
      </div>
      <Now actor={actor} />
      {actor.role === "admin" && <Recent actor={actor} />}
    </>
  );
}

/** Один и тот же запрос нужен нескольким блокам страницы, а выполняется один раз. */
const loadSummary = cache(async (actor: Actor, period: Period) => analyticsSummary(await getDb(), actor, period));
const loadStock = cache(async (actor: Actor) => stockReport(await getDb(), actor));
const loadOrders = cache(async (actor: Actor) => orderSummary(await getDb(), actor));
const loadClients = cache(async (actor: Actor) => clientSummary(await getDb(), actor));

/** Адреса списков с теми же днями и тем же ответственным, что в показателе. */
function linksFor(actor: Actor, { from, to }: { from: string; to: string }) {
  const owner: Record<string, string> = actor.role === "admin" ? {} : { owner: actor.id };
  const link = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams({ ...params, from, to })}`;
  return {
    delivered: link("/orders", { state: "delivered", ...owner }),
    orders: (state: string) => link("/orders", { state, ...owner }),
    returns: link("/returns", { state: "completed", ...owner }),
    money: link("/finance", { type: "money" }),
    clients: link("/clients", { state: "all", ...owner }),
    products: link("/analytics", { tab: "products", period: "custom" }),
  };
}

async function Sales({ actor, period, isNew, children }: { actor: Actor; period: Period; isNew: boolean; children: ReactNode }) {
  const [t, { current, previous, chart }] = await Promise.all([getTranslations("analytics"), loadSummary(actor, period)]);
  const links = linksFor(actor, period);
  const isAdmin = actor.role === "admin";
  const hasChart = chart.points.length > 1 && current.revenue > 0;
  return (
    <section className={styles.sales}>
      <div className={styles.front} data-side={hasChart}>
        <div data-guide="sales" className={styles.main}>
          <ShelfPanel className={styles.lead}>
            <h2>{t(isAdmin ? "revenue" : "ownSales")}</h2>
            <p>
              <Link href={links.delivered}><RollingNumber value={current.revenue} isAnimated={isNew} /></Link>
              <Change now={current.revenue} before={previous.revenue} />
            </p>
          </ShelfPanel>
          {children}
          {hasChart && (
            <ColumnChart
              title={t(`by.${chart.unit}`)}
              points={chart.points.map((point) => ({
                key: point.from,
                value: point.value,
                label: formatRange(point),
                short: formatDay(point.from).slice(0, chart.unit === "month" ? undefined : 5).slice(chart.unit === "month" ? 3 : 0),
                href: linksFor(actor, point).delivered,
              }))}
            />
          )}
          {current.revenue === 0 && <p className={styles.calm}>{t("noSales")}</p>}
        </div>
        {current.revenue > 0 && <Mix actor={actor} period={period} />}
      </div>
      <Stats>
        <Stat label={t("netRevenue")} value={current.netRevenue} before={previous.netRevenue} href={links.products} />
        {current.grossProfit !== undefined && <Stat label={t("grossProfit")} value={current.grossProfit} before={previous.grossProfit} href={links.products} />}
        {current.received !== undefined && <Stat label={t("received")} value={current.received} before={previous.received} href={links.money} />}
        <Stat label={t("returnsLine", { count: current.returnsCount })} value={current.returns} before={previous.returns} href={links.returns} />
        <Stat label={t("deliveredOrders")} value={current.deliveredOrders} before={previous.deliveredOrders} unit="count" href={links.delivered} />
        <Stat label={t("averageOrder")} value={current.averageOrder} before={previous.averageOrder} href={links.delivered} />
        <Stat label={t("deliveryFees")} value={current.deliveryFees} before={previous.deliveryFees} href={links.delivered} />
        <Stat label={t("newClients")} value={current.newClients} before={previous.newClients} unit="count" href={links.clients} />
      </Stats>
    </section>
  );
}

/** Что именно продавалось: доли категорий и лидеры. */
async function Mix({ actor, period }: { actor: Actor; period: Period }) {
  const [t, locale, mix] = await Promise.all([getTranslations("mix"), getLocale().then(toLocale), productMix(await getDb(), actor, period)]);
  if (mix.sections.length === 0) return null;
  const named = (rows: typeof mix.leaders) => rows.map(({ nameRu, nameUz, ...row }) => ({ ...row, name: localName(locale, { nameRu, nameUz }) }));
  return (
    <ProductMix
      sections={mix.sections.map(({ nameRu, nameUz, leaders, ...section }) => ({ ...section, name: section.id ? localName(locale, { nameRu, nameUz }) : t("other"), leaders: named(leaders) }))}
      leaders={named(mix.leaders)}
      quantity={mix.quantity}
      days={period.days}
      href={`/analytics?${new URLSearchParams({ tab: "products", ...periodParams(period) })}`}
    />
  );
}

/** Четыре главных раздела с тем, что в них происходит сейчас. Выбранный период на них не влияет. */
async function Tiles({ actor }: { actor: Actor }) {
  const [t, orders, clients, stock] = await Promise.all([getTranslations(), loadOrders(actor), loadClients(actor), loadStock(actor)]);
  const tiles = [
    { name: "orders", value: orders.draft + orders.confirmed + orders.packing + orders.shipping, href: "/orders" },
    { name: "clients", value: clients.active, href: "/clients" },
    { name: "inventory", value: stock.quantity, href: "/inventory" },
    { name: "deliveries", value: orders.shipping, href: "/deliveries" },
  ] as const;
  return (
    <ul data-guide="tiles" className={styles.tiles} aria-label={t("home.tiles.label")}>
      {tiles.map(({ name, value, href }) => (
        <li key={name}>
          <Link href={href}>
            <span>
              {t(`nav.${name}`)}
              <strong>{formatNumber(value)}</strong>
              <small>{t(`home.tiles.${name}`)}</small>
            </span>
            <Scene name={name} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const STATUSES = ["draft", "confirmed", "packing", "shipping", "delivered", "cancelled"] as const;

async function Orders({ actor, period }: { actor: Actor; period: Period }) {
  const [t, { orders }] = await Promise.all([getTranslations(), loadSummary(actor, period)]);
  const links = linksFor(actor, period);
  const max = Math.max(0, ...Object.values(orders));
  return (
    <section>
      <h2>{t("analytics.createdOrders")}</h2>
      {max === 0 ? (
        <p className={styles.calm}>{t("analytics.noOrders")}</p>
      ) : (
        <ul className={styles.statuses}>
          {STATUSES.filter((status) => orders[status]).map((status) => (
            <li key={status}>
              <Link href={`${links.orders(status)}&by=created`}>
                {t(`orders.statuses.${status}`)} <strong>{formatNumber(orders[status] ?? 0)}</strong>
              </Link>
              <Bar value={orders[status] ?? 0} max={max} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Склад и долги всегда на текущий момент, выбранный период на них не влияет. */
async function Now({ actor }: { actor: Actor }) {
  const [t, stock, { debt }] = await Promise.all([getTranslations("analytics"), loadStock(actor), loadSummary(actor, resolvePeriod({ period: "today" }))]);
  const isAdmin = actor.role === "admin";
  return (
    <section className={styles.now}>
      <header>
        <h2>{t("now")}</h2>
        <p>{t("nowHint")}</p>
      </header>
      <Stats>
        <Stat label={t(isAdmin ? "debt" : "ownDebt")} value={debt.total} href={isAdmin ? "/finance/debts" : "/orders?state=debt"} />
        <Stat label={t("overdue")} value={debt.overdue} href={isAdmin ? "/finance/debts?state=overdue" : "/orders?state=overdue"} tone={debt.overdue > 0 ? "warn" : undefined} />
        <Stat label={t("onHand")} value={stock.quantity} unit="count" href="/analytics?tab=stock" />
        {stock.value !== undefined && <Stat label={t("stockValue")} value={stock.value} href="/analytics?tab=stock" />}
      </Stats>
    </section>
  );
}

/** Что нужно сделать сегодня. Пункты без записей не показываются. */
async function Attention({ actor }: { actor: Actor }) {
  const db = await getDb();
  const [t, low, lots, clients, orders, deliveries, returns, finance] = await Promise.all([
    getTranslations("home"),
    listProducts(db, actor, { q: "", category: undefined, state: "low", page: 1 }),
    listLots(db, actor, { state: "attention" }),
    loadClients(actor),
    loadOrders(actor),
    deliverySummary(db, actor),
    returnSummary(db, actor),
    actor.role === "admin" ? financeSummary(db, actor) : null,
  ]);
  const expired = lots.filter((lot) => lot.state === "expired").length;
  const items = [
    { key: "toConfirm", count: orders.draft, href: "/orders?state=draft" },
    { key: "toPack", count: orders.confirmed, href: "/orders?state=confirmed" },
    { key: "toShip", count: orders.packing, href: "/orders?state=packing" },
    { key: "failedDeliveries", count: deliveries.failed, href: "/deliveries" },
    { key: "lateDeliveries", count: deliveries.late, href: "/deliveries" },
    { key: "toAcceptReturn", count: actor.role === "admin" ? returns.approved : 0, href: "/returns?state=approved" },
    ...(finance
      ? ([
          { key: "toApproveReturn", count: returns.requested, href: "/returns?state=requested" },
          { key: "toRefund", count: orders.toRefund, href: "/finance/debts?state=refund" },
          { key: "overdue", count: finance.overdueOrders, href: "/finance/debts?state=overdue" },
        ] as const)
      : []),
    { key: "contactDue", count: clients.contactDue, href: "/clients?state=contact" },
    { key: "lowStock", count: low.total, href: "/inventory?state=low" },
    { key: "expired", count: expired, href: "/inventory/expiry?state=expired" },
    { key: "expiring", count: lots.length - expired, href: "/inventory/expiry?state=expiring" },
  ] as const;
  const urgent = items.filter((item) => item.count > 0);
  return (
    <section data-guide="attention">
      <h2>{t("attention")}</h2>
      {urgent.length === 0 ? (
        <p className={styles.calm}>{t("calm")}</p>
      ) : (
        <ul className={styles.attention}>
          {urgent.map(({ key, count, href }) => (
            <li key={key}>
              <Link href={href}>
                <strong>{formatNumber(count)}</strong> {t(key)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function Recent({ actor }: { actor: Actor }) {
  const [t, recent] = await Promise.all([getTranslations(), listAudit(await getDb(), actor, { pageSize: 6 })]);
  return (
    <section className={styles.now}>
      <h2>{t("home.recent")}</h2>
      <ul className={styles.recent}>
        {recent.items.map((item) => (
          <li key={item.id}>
            <span>
              {t(`audit.actions.${item.action as "login"}`)}
              <small>{auditName(t, item)}</small>
            </span>
            <time dateTime={item.createdAt.toISOString()}>{formatDateTime(item.createdAt)}</time>
          </li>
        ))}
      </ul>
      <Link href="/audit">{t("home.allActions")}</Link>
    </section>
  );
}
