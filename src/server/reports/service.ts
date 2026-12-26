import { createTranslator } from "next-intl";
import { formatDay, localName } from "@/components/format";
import { MESSAGES, type Locale, type Messages } from "@/i18n/config";
import { periodFilter, type Range } from "../analytics/period";
import { analyticsSummary, clientReport, employeeReport, productReport, stockReport, type Totals } from "../analytics/service";
import { writeAudit } from "../audit/service";
import type { Actor } from "../auth/actor";
import { listProducts } from "../catalog/service";
import { today } from "../dates";
import type { Db } from "../db/client";
import { AppError, notFound } from "../errors";
import { debtFilter, listDebts, listTransactions, transactionFilter } from "../finance/service";
import { buildWorkbook, type Sheet } from "./xlsx";

export type ReportName = keyof Messages["reports"]["names"];

/** Больше строк в один файл не выгружаем: пусть лучше человек сузит отчёт, чем получит его обрезанным. */
const MAX_ROWS = 50_000;

const translator = (locale: Locale) => createTranslator({ locale, messages: MESSAGES[locale] });
type Context = { db: Db; actor: Actor; params: Record<string, string>; locale: Locale; t: ReturnType<typeof translator>; name: string };
/** За что собран отчёт — для журнала. Фильтр хранится ключом: журнал могут читать на другом языке. */
type Scope = { reportPeriod?: string; reportFilter?: string; reportSearch?: string };
type Report = { sheets: Sheet[]; scope: Scope };

const rangeText = ({ from, to }: Range) => [...new Set([from, to])].map(formatDay).join(" – ");
/** В операциях может быть задан только один край: «01.12.2026 – …». */
const openRange = ({ from, to }: Partial<Range>) => (from && to ? rangeText({ from, to }) : from || to ? `${from ? formatDay(from) : "…"} – ${to ? formatDay(to) : "…"}` : "");
const isWhole = ({ pages }: { pages: number }) => {
  if (pages > 1) throw new AppError(400, "report_too_large", { values: { max: MAX_ROWS } });
};

/** Права проверяют сами отчёты: файл собирается теми же функциями, что и экран. */
const REPORTS: Record<ReportName, (context: Context) => Promise<Report>> = {
  async summary({ db, actor, params, t, name }) {
    const period = periodFilter.parse(params);
    const { current, previous, chart, debt } = await analyticsSummary(db, actor, period);
    const isAdmin = actor.role === "admin";
    const lines: [label: string, key: keyof Totals][] = [
      [t(isAdmin ? "analytics.revenue" : "analytics.ownSales"), "revenue"],
      [t("reports.returnsSum"), "returns"],
      [t("reports.returnsCount"), "returnsCount"],
      [t("analytics.netRevenue"), "netRevenue"],
      [t("analytics.grossProfit"), "grossProfit"],
      [t("analytics.received"), "received"],
      [t("analytics.deliveredOrders"), "deliveredOrders"],
      [t("analytics.averageOrder"), "averageOrder"],
      [t("analytics.deliveryFees"), "deliveryFees"],
      [t("analytics.newClients"), "newClients"],
    ];
    const days = rangeText(period);
    const nowLine = (label: string, value: number) => [`${label} (${t("reports.now")})`, value, null];
    return {
      scope: { reportPeriod: days },
      sheets: [
        {
          name,
          title: `${name}, ${days}`,
          columns: [{ title: t("reports.indicator"), width: 44 }, { title: days, kind: "number", width: 26 }, { title: rangeText(period.previous), kind: "number", width: 26 }],
          // Прибыль и полученные деньги приходят только администратору.
          rows: [
            ...lines.filter(([, key]) => current[key] !== undefined).map(([label, key]) => [label, current[key] ?? null, previous[key] ?? null]),
            nowLine(t(isAdmin ? "analytics.debt" : "analytics.ownDebt"), debt.total),
            nowLine(t("analytics.overdue"), debt.overdue),
          ],
        },
        {
          name: t(`analytics.by.${chart.unit}`),
          title: `${t(isAdmin ? "analytics.revenue" : "analytics.ownSales")}, ${days}`,
          columns: [{ title: t("analytics.period"), width: 28 }, { title: t("reports.sum"), kind: "number", total: true }],
          rows: chart.points.map((point) => [rangeText(point), point.value]),
        },
      ],
    };
  },

  async products({ db, actor, params, locale, t, name }) {
    const period = periodFilter.parse(params);
    const rows = await productReport(db, actor, period);
    const isAdmin = actor.role === "admin";
    return {
      scope: { reportPeriod: rangeText(period) },
      sheets: [
        {
          name,
          title: `${name}, ${rangeText(period)}`,
          columns: [
            { title: t("audit.fields.sku"), width: 16 },
            { title: t("analytics.columns.product"), width: 44 },
            { title: t("reports.sold"), kind: "number", total: true },
            { title: t("reports.sum"), kind: "number", total: true },
            { title: t("reports.returnedQuantity"), kind: "number", total: true },
            { title: t("reports.returnsSum"), kind: "number", total: true },
            ...(isAdmin ? [{ title: t("reports.profit"), kind: "number", total: true } as const] : []),
          ],
          rows: rows.map((row) => [row.sku, localName(locale, row), row.quantity, row.net, row.returnedQuantity, row.returnedNet, row.profit ?? null]),
        },
      ],
    };
  },

  async clients({ db, actor, params, t, name }) {
    const period = periodFilter.parse(params);
    const { top } = await clientReport(db, actor, period, MAX_ROWS + 1);
    isWhole({ pages: top.length > MAX_ROWS ? 2 : 1 });
    return {
      scope: { reportPeriod: rangeText(period) },
      sheets: [
        {
          name,
          title: `${name}, ${rangeText(period)}`,
          columns: [{ title: t("analytics.columns.client"), width: 36 }, { title: t("reports.salon"), width: 32 }, { title: t("analytics.columns.orders"), kind: "number", total: true }, { title: t("reports.sum"), kind: "number", total: true }],
          rows: top.map((row) => [row.fullName, row.salon, row.orders, row.revenue]),
        },
      ],
    };
  },

  async employees({ db, actor, params, t, name }) {
    const period = periodFilter.parse(params);
    const rows = await employeeReport(db, actor, period);
    return {
      scope: { reportPeriod: rangeText(period) },
      sheets: [
        {
          name,
          title: `${name}, ${rangeText(period)}`,
          columns: [
            { title: t("analytics.columns.employee"), width: 32 },
            { title: t("audit.fields.position"), width: 26 },
            { title: t("reports.createdOrders"), kind: "number", total: true },
            { title: t("analytics.deliveredOrders"), kind: "number", total: true },
            { title: t("analytics.revenue"), kind: "number", total: true },
            { title: t("reports.returnsSum"), kind: "number", total: true },
            { title: t("reports.average"), kind: "number" },
          ],
          rows: rows.map((row) => [row.fullName, row.position, row.created, row.delivered, row.revenue, row.returns, row.averageOrder]),
        },
      ],
    };
  },

  async stock({ db, actor, locale, t, name }) {
    const [report, products] = await Promise.all([stockReport(db, actor), listProducts(db, actor, { q: "", category: undefined, state: "active", page: 1 }, MAX_ROWS)]);
    isWhole(products);
    const value = actor.role === "admin" ? [{ title: t("reports.value"), kind: "number", total: true } as const] : [];
    const day = formatDay(today());
    return {
      scope: { reportPeriod: day },
      sheets: [
        {
          name,
          title: `${name}, ${day}`,
          columns: [
            { title: t("audit.fields.sku"), width: 16 },
            { title: t("analytics.columns.product"), width: 44 },
            { title: t("analytics.columns.category"), width: 26 },
            { title: t("reports.onHand"), kind: "number", total: true },
            { title: t("reports.available"), kind: "number", total: true },
            { title: t("reports.reserved"), kind: "number", total: true },
            { title: t("reports.inTransit"), kind: "number", total: true },
            { title: t("reports.owned"), kind: "number", total: true },
            { title: t("audit.fields.minStock"), kind: "number" },
            { title: t("reports.nearestExpiry"), kind: "day", width: 18 },
            ...value,
          ],
          rows: products.items.map((row) => [
            row.sku,
            localName(locale, row),
            locale === "ru" ? row.categoryRu : row.categoryUz,
            row.onHand,
            row.available,
            row.reserved,
            row.inTransit,
            row.onHand + row.inTransit,
            row.minStock,
            row.nearestExpiry,
            row.averageCost === undefined ? null : row.onHand * row.averageCost + (row.inTransitCost ?? 0),
          ]),
        },
        {
          name: t("reports.byCategory"),
          title: `${t("reports.byCategory")}, ${day}`,
          columns: [{ title: t("analytics.columns.category"), width: 32 }, { title: t("reports.onHand"), kind: "number", total: true }, { title: t("reports.inTransit"), kind: "number", total: true }, { title: t("analytics.lowStock"), kind: "number", total: true, width: 26 }, ...value],
          rows: report.categories.map((row) => [localName(locale, row), row.quantity, row.inTransit, row.low, row.value ?? null]),
        },
      ],
    };
  },

  async transactions({ db, actor, params, t, name }) {
    const filter = transactionFilter.parse(params);
    const list = await listTransactions(db, actor, { ...filter, page: 1 }, MAX_ROWS);
    isWhole(list);
    const days = openRange(filter);
    return {
      scope: { reportFilter: `filters.${filter.type}`, ...(days && { reportPeriod: days }), ...(filter.q && { reportSearch: filter.q }) },
      sheets: [
        {
          name,
          title: [t(`finance.filters.${filter.type}`), days, filter.q].filter(Boolean).join(", "),
          columns: [
            { title: t("finance.columns.when"), kind: "moment" },
            { title: t("finance.columns.operation"), width: 24 },
            { title: t("reports.method"), width: 24 },
            { title: t("finance.columns.order"), width: 14 },
            { title: t("orders.columns.client") },
            { title: t("finance.columns.money"), kind: "number", total: true },
            { title: t("finance.columns.charge"), kind: "number", total: true },
            { title: t("audit.fields.comment"), width: 36 },
            { title: t("analytics.columns.employee") },
          ],
          rows: list.items.map((row) => [
            row.createdAt,
            t(`finance.types.${row.type}`),
            row.method && [t(`orders.methods.${row.method}`), row.withCourier && t("finance.withCourier")].filter(Boolean).join(", "),
            row.orderNumber,
            row.clientName,
            row.paidDelta,
            row.chargeDelta,
            row.comment,
            row.actorName,
          ]),
        },
      ],
    };
  },

  async debts({ db, actor, params, t, name }) {
    const { state } = debtFilter.parse(params);
    const list = await listDebts(db, actor, { state, page: 1 }, MAX_ROWS);
    isWhole(list);
    const day = formatDay(today());
    return {
      scope: { reportFilter: `debtStates.${state}`, reportPeriod: day },
      sheets: [
        {
          name,
          title: `${t(`finance.debtStates.${state}`)}, ${day}`,
          columns: [
            { title: t("orders.columns.number"), width: 14 },
            { title: t("orders.columns.client") },
            { title: t("reports.phone"), width: 20 },
            { title: `${t(state === "refund" ? "finance.totals.toRefund" : "finance.totals.debt")}, ${t("reports.currency")}`, kind: "number", total: true, width: 22 },
            { title: t("finance.columns.delivered"), kind: "day" },
            { title: t("finance.overdue"), width: 14 },
            { title: t("orders.columns.owner") },
          ],
          rows: list.items.map((row) => [row.number, row.clientName, row.clientPhone, Math.abs(row.remaining), row.deliveredAt, row.isOverdue && row.remaining > 0 ? t("common.yes") : null, row.ownerName]),
        },
      ],
    };
  },
};

const isReport = (name: string): name is ReportName => Object.hasOwn(REPORTS, name);

/** Файл Excel на языке интерфейса. Кто и что выгрузил, остаётся в журнале. */
export async function exportReport(db: Db, actor: Actor, reportName: string, params: Record<string, string>, locale: Locale) {
  if (!isReport(reportName)) throw notFound();
  const t = translator(locale);
  const name = t(`reports.names.${reportName}`);
  const { sheets, scope } = await REPORTS[reportName]({ db, actor, params, locale, t, name });
  const file = buildWorkbook(sheets, t("reports.total"));
  await writeAudit(db, { actorId: actor.id, action: "report_exported", entityType: "report", entityName: reportName, after: scope, ip: actor.ip });
  return { file, fileName: `${name} ${formatDay(today())}.xlsx` };
}
