import { Tabs } from "@/components/tabs";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ExportButton } from "@/components/export-button";
import { formatNumber, localName } from "@/components/format";
import page from "@/components/page.module.css";
import { PeriodPicker, periodParams } from "@/components/period-picker";
import { Bar, Stat, Stats } from "@/components/stats";
import table from "@/components/table.module.css";
import { toLocale } from "@/i18n/config";
import { periodFilter, type Period } from "@/server/analytics/period";
import { clientReport, employeeReport, productReport, stockReport } from "@/server/analytics/service";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { requireOffice } from "@/server/page";
import { Empty, Scene } from "@/components/scene";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("analytics"))("title") });

const TABS = ["products", "clients", "employees", "stock"] as const;
type Tab = (typeof TABS)[number];
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
type ReportProps = { actor: Actor; period: Period };

export default async function AnalyticsPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const params = await searchParams;
  const period = periodFilter.parse(params);
  const t = await getTranslations("analytics");
  // Сравнение сотрудников видит только администратор.
  const tabs = TABS.filter((tab) => tab !== "employees" || actor.role === "admin");
  const current: Tab = tabs.find((tab) => tab === params.tab) ?? "products";
  const kept = periodParams(period);
  const Report = { products: Products, clients: Clients, employees: Employees, stock: Stock }[current];
  return (
    <>
      <header className={page.header}>
        <Scene name="analytics" />
        <h1>{t("title")}</h1>
        <ExportButton report={current} params={kept} />
      </header>
      <Tabs label={t("tabs.label")} current={current}>
        {tabs.map((tab) => (
          <Link key={tab} href={`/analytics?${new URLSearchParams({ tab, ...kept })}`} aria-current={tab === current ? "page" : undefined}>
            {t(`tabs.${tab}`)}
          </Link>
        ))}
      </Tabs>
      {current === "stock" ? <p className={page.muted}>{t("nowHint")}</p> : <PeriodPicker path="/analytics" period={period} extra={{ tab: current }} />}
      <Report actor={actor} period={period} />
    </>
  );
}

const moneyFormat = async () => {
  const t = await getTranslations("common");
  return (value: number) => t("money", { value: formatNumber(value) });
};

async function Products({ actor, period }: ReportProps) {
  const [t, locale, money, rows] = await Promise.all([getTranslations("analytics"), getLocale().then(toLocale), moneyFormat(), productReport(await getDb(), actor, period)]);
  if (rows.length === 0) return <Empty scene="analytics">{t("empty")}</Empty>;
  const max = Math.max(...rows.map((row) => row.net));
  const isAdmin = actor.role === "admin";
  const total = (key: "net" | "returnedNet") => rows.reduce((sum, row) => sum + row[key], 0);
  return (
    <section className={page.section}>
      <Stats>
        <Stat label={t("columns.net")} value={total("net")} />
        <Stat label={t("netRevenue")} value={total("net") - total("returnedNet")} />
        {isAdmin && <Stat label={t("grossProfit")} value={rows.reduce((sum, row) => sum + (row.profit ?? 0), 0)} />}
      </Stats>
      <p className={page.muted}>{t("productsHint")}</p>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">{t("columns.product")}</th>
            <th scope="col">{t("columns.sold")}</th>
            <th scope="col">{t("columns.net")}</th>
            <th scope="col">{t("columns.returned")}</th>
            {isAdmin && <th scope="col">{t("columns.profit")}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.productId}>
              <th scope="row">
                <Link href={`/inventory/${row.productId}`}>{localName(locale, row)}</Link>
                <small>{row.sku}</small>
              </th>
              <td data-label={t("columns.sold")} className={table.number}>{formatNumber(row.quantity)}</td>
              <td data-label={t("columns.net")} className={table.number}>
                {money(row.net)}
                <Bar value={row.net} max={max} />
              </td>
              <td data-label={t("columns.returned")} className={table.number}>{row.returnedQuantity > 0 ? `${formatNumber(row.returnedQuantity)} (${money(row.returnedNet)})` : "—"}</td>
              {row.profit !== undefined && <td data-label={t("columns.profit")} className={table.number}>{money(row.profit)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

async function Clients({ actor, period }: ReportProps) {
  const [t, money, report] = await Promise.all([getTranslations("analytics"), moneyFormat(), clientReport(await getDb(), actor, period)]);
  const owner: Record<string, string> = actor.role === "admin" ? {} : { owner: actor.id };
  const max = report.top[0]?.revenue ?? 0;
  return (
    <>
      <Stats>
        <Stat label={t("newClients")} value={report.created} unit="count" href={`/clients?${new URLSearchParams({ state: "all", ...owner, from: period.from, to: period.to })}`} />
        <Stat label={t("boughtOf")} value={report.bought} unit="count" />
        <Stat label={t("inactive")} value={report.inactive} unit="count" note={t("nowHint")} href="/clients?state=inactive" tone={report.inactive > 0 ? "warn" : undefined} />
      </Stats>
      <section className={page.section}>
        <h2>{t("clientsTop")}</h2>
        <p className={page.muted}>{t("clientsHint")}</p>
        {report.top.length === 0 ? (
          <Empty scene="analytics">{t("empty")}</Empty>
        ) : (
          <table className={table.table}>
            <thead>
              <tr>
                <th scope="col">{t("columns.client")}</th>
                <th scope="col">{t("columns.orders")}</th>
                <th scope="col">{t("columns.net")}</th>
              </tr>
            </thead>
            <tbody>
              {report.top.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    {row.canOpen ? <Link href={`/clients/${row.id}`}>{row.fullName}</Link> : row.fullName}
                    {row.salon && <small>{row.salon}</small>}
                  </th>
                  <td data-label={t("columns.orders")} className={table.number}>{formatNumber(row.orders)}</td>
                  <td data-label={t("columns.net")} className={table.number}>
                    {money(row.revenue)}
                    <Bar value={row.revenue} max={max} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

async function Employees({ actor, period }: ReportProps) {
  const [t, money, rows] = await Promise.all([getTranslations("analytics"), moneyFormat(), employeeReport(await getDb(), actor, period)]);
  if (rows.length === 0) return <Empty scene="analytics">{t("empty")}</Empty>;
  const max = Math.max(...rows.map((row) => row.revenue));
  return (
    <section className={page.section}>
      <p className={page.muted}>{t("employeesHint")}</p>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">{t("columns.employee")}</th>
            <th scope="col">{t("columns.created")}</th>
            <th scope="col">{t("columns.delivered")}</th>
            <th scope="col">{t("columns.revenue")}</th>
            <th scope="col">{t("columns.returned")}</th>
            <th scope="col">{t("columns.average")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">
                <Link href={`/orders?${new URLSearchParams({ state: "delivered", owner: row.id, from: period.from, to: period.to })}`}>{row.fullName}</Link>
                <small>{row.position}</small>
              </th>
              <td data-label={t("columns.created")} className={table.number}>{formatNumber(row.created)}</td>
              <td data-label={t("columns.delivered")} className={table.number}>{formatNumber(row.delivered)}</td>
              <td data-label={t("columns.revenue")} className={table.number}>
                {money(row.revenue)}
                <Bar value={row.revenue} max={max} />
              </td>
              <td data-label={t("columns.returned")} className={table.number}>{row.returns > 0 ? money(row.returns) : "—"}</td>
              <td data-label={t("columns.average")} className={table.number}>{money(row.averageOrder)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

async function Stock({ actor }: ReportProps) {
  const [t, locale, money, report] = await Promise.all([getTranslations("analytics"), getLocale().then(toLocale), moneyFormat(), stockReport(await getDb(), actor)]);
  const max = Math.max(0, ...report.categories.map((row) => row.quantity));
  return (
    <>
      <Stats>
        <Stat label={t("onHand")} value={report.quantity} unit="count" href="/inventory" />
        <Stat label={t("inTransit")} value={report.inTransit} unit="count" href="/deliveries" />
        {report.value !== undefined && <Stat label={t("stockValue")} value={report.value} />}
        <Stat label={t("lowStock")} value={report.low} unit="count" href="/inventory?state=low" tone={report.low > 0 ? "warn" : undefined} />
        <Stat label={t("expiring")} value={report.expiring} unit="count" href="/inventory/expiry?state=expiring" tone={report.expiring > 0 ? "warn" : undefined} />
        <Stat label={t("expired")} value={report.expired} unit="count" href="/inventory/expiry?state=expired" tone={report.expired > 0 ? "warn" : undefined} />
      </Stats>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">{t("columns.category")}</th>
            <th scope="col">{t("columns.quantity")}</th>
            <th scope="col">{t("columns.inTransit")}</th>
            <th scope="col">{t("columns.low")}</th>
            {report.value !== undefined && <th scope="col">{t("columns.value")}</th>}
          </tr>
        </thead>
        <tbody>
          {report.categories.map((row) => (
            <tr key={row.id}>
              <th scope="row"><Link href={`/inventory?category=${row.id}`}>{localName(locale, row)}</Link></th>
              <td data-label={t("columns.quantity")} className={table.number}>
                {formatNumber(row.quantity)}
                <Bar value={row.quantity} max={max} />
              </td>
              <td data-label={t("columns.inTransit")} className={table.number}>{row.inTransit > 0 ? formatNumber(row.inTransit) : "—"}</td>
              <td data-label={t("columns.low")} className={table.number}>{row.low > 0 ? formatNumber(row.low) : "—"}</td>
              {row.value !== undefined && <td data-label={t("columns.value")} className={table.number}>{money(row.value)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
