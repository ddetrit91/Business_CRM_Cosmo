import { and, asc, eq, lt } from "drizzle-orm";
import { resolvePeriod } from "../analytics/period";
import { analyticsSummary } from "../analytics/service";
import { assertAdmin, type Actor } from "../auth/actor";
import { listProducts } from "../catalog/service";
import { startOfDay, today } from "../dates";
import type { Db } from "../db/client";
import { employees, jobRuns } from "../db/schema";
import { deliverySummary, listDeliveries } from "../deliveries/queries";
import { financeSummary, listDebts } from "../finance/service";
import { notify, settleNotices } from "../notifications/service";
import { listLots } from "../stock/service";

/** Сколько строк показать в каждом списке сводки. Остальные — по ссылке. */
const SHOWN = 6;
const ALL_LOW = 1000;
/** Восемь утра по Ташкенту. */
const MORNING = 8 * 60 * 60 * 1000;

/** Утренняя сводка: итог вчерашнего дня и то, чем заняться сегодня. Считается по тем же функциям, что и сами разделы. */
export async function morningSummary(db: Db, actor: Actor) {
  assertAdmin(actor);
  const day = today();
  const [{ current, previous, debt, period }, finance, overdue, counts, deliveries, low, lots] = await Promise.all([
    analyticsSummary(db, actor, resolvePeriod({ period: "yesterday" })),
    financeSummary(db, actor),
    listDebts(db, actor, { state: "overdue", page: 1 }, SHOWN),
    deliverySummary(db, actor),
    listDeliveries(db, actor, { day, courier: undefined }),
    listProducts(db, actor, { q: "", category: undefined, state: "low", page: 1 }, ALL_LOW),
    listLots(db, actor, { state: "attention" }),
  ]);
  const late = deliveries.items.filter((item) => item.isOverdue);
  const expired = lots.filter((lot) => lot.state === "expired").length;
  return {
    day,
    yesterday: period.from,
    sales: { current, previous },
    debts: { ...debt, overdueOrders: finance.overdueOrders, oldest: overdue.items },
    // Недоставленные видны, даже если опаздывающих много: их товар ещё у курьера.
    late: { ...counts, deliveries: [...late.slice(0, Math.max(SHOWN / 2, SHOWN - deliveries.failed.length)), ...deliveries.failed].slice(0, SHOWN) },
    ending: {
      low: low.total,
      // Сначала то, чего уже нет или осталось меньше всего.
      products: low.items.toSorted((a, b) => a.available - b.available).slice(0, SHOWN),
      expired,
      expiring: lots.length - expired,
      lots: lots.slice(0, SHOWN),
    },
  };
}
export type MorningSummary = Awaited<ReturnType<typeof morningSummary>>;

/**
 * Раз в день после восьми утра. Отметка о запуске и уведомление пишутся вместе:
 * если сводка не собралась, следующий запрос попробует снова.
 */
export async function sendMorningSummary(db: Db, now = new Date()) {
  const day = today();
  const start = new Date(startOfDay(day).getTime() + MORNING);
  if (now < start) return;
  const [last] = await db.select({ ranAt: jobRuns.ranAt }).from(jobRuns).where(eq(jobRuns.name, "morning"));
  if (last && last.ranAt >= start) return;
  await db.transaction(async (tx) => {
    const [claimed] = await tx
      .insert(jobRuns)
      .values({ name: "morning", ranAt: now })
      .onConflictDoUpdate({ target: jobRuns.name, set: { ranAt: now }, setWhere: lt(jobRuns.ranAt, start) })
      .returning();
    if (!claimed) return;
    const [admin] = await tx.select().from(employees).where(and(eq(employees.role, "admin"), eq(employees.status, "active"))).orderBy(asc(employees.createdAt)).limit(1);
    if (!admin) return;
    const { sales, debts, late, ending } = await morningSummary(tx, admin);
    const key = `morning:${day}`;
    await settleNotices(tx, "morning:", [key]);
    await notify(tx, {
      type: "morning_summary",
      key,
      href: "/summary",
      admins: true,
      params: { day, revenue: sales.current.revenue, debt: debts.total, overdue: debts.overdue, late: late.late, failed: late.failed, low: ending.low },
    });
  });
}
