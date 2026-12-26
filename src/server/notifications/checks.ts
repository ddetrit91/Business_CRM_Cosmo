import { and, asc, desc, eq, gt, inArray, isNotNull, lt, lte, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { clearOldConversations } from "../assistant/service";
import { moveBonus, oldBonusIncome } from "../bonuses/service";
import { addDays, today } from "../dates";
import type { Db } from "../db/client";
import { clients, employees, financeTransactions, jobRuns, notifications, orderItems, orders, products, stockLevels, stockLots, stockMovements } from "../db/schema";
import { logError } from "../errors";
import { courierCash, orderBalances, remainingOf } from "../finance/ledger";
import { orderNumber } from "../orders/calc";
import { reconcilePayments } from "../payments/service";
import { expiredBefore, getSettings } from "../settings/service";
import { lockLevels, lotTotals, syncStockAlerts } from "../stock/levels";
import { isClosedNotice, notify, syncNotices, type NotificationType } from "./service";

const DAY = 24 * 60 * 60 * 1000;
const KEEP_READ_DAYS = 90;

/**
 * Проверки по времени: сроки, просрочка, напоминания. Отдельный планировщик не нужен:
 * раз в час их запускает первый же запрос за уведомлениями.
 */
export async function runChecksIfDue(db: Db) {
  const now = new Date();
  const [claimed] = await db
    .insert(jobRuns)
    .values({ name: "checks", ranAt: now })
    .onConflictDoUpdate({ target: jobRuns.name, set: { ranAt: now }, setWhere: lt(jobRuns.ranAt, new Date(now.getTime() - DAY / 24)) })
    .returning();
  if (!claimed) return;
  await runChecks(db);
  // Обращается к чужому серверу, поэтому идёт отдельно и базу не держит.
  await reconcilePayments(db).catch((error: unknown) => logError("checks/payments", error));
}

/** Каждая проверка сама по себе: сбой одной не отменяет остальные. */
export async function runChecks(db: Db) {
  for (const check of [stockAlerts, lots, shortages, overdueDebts, contacts, heldCash, burnBonuses, stockTotals, cleanUp, clearOldConversations]) {
    try {
      await db.transaction((tx) => check(tx));
    } catch (error) {
      logError(`checks/${check.name}`, error);
    }
  }
}

/** Остатки сначала блокируются: иначе проверка могла бы записать состояние, которое только что изменило поступление. */
async function stockAlerts(tx: Db) {
  const all = await tx.select({ id: stockLevels.productId }).from(stockLevels);
  if (all.length === 0) return;
  await lockLevels(tx, all.map((row) => row.id));
  await syncStockAlerts(tx);
}

/** Партии, срок которых скоро истечёт или уже истёк. */
async function lots(tx: Db) {
  const settings = await getSettings(tx);
  const limit = expiredBefore(settings);
  const rows = limit
    ? await tx
        .select({ id: stockLots.id, expiresOn: stockLots.expiresOn, quantity: stockLots.remaining, productId: products.id, nameRu: products.nameRu, nameUz: products.nameUz })
        .from(stockLots)
        .innerJoin(products, eq(products.id, stockLots.productId))
        .where(and(gt(stockLots.remaining, 0), lte(stockLots.expiresOn, addDays(limit, settings.expiryWarningDays))))
    : [];
  const notices = rows.map(({ id, expiresOn, quantity, productId, nameRu, nameUz }) => {
    const type = expiresOn! < limit! ? ("lot_expired" as const) : ("lot_expiring" as const);
    return { type, key: `${type}:${id}`, admins: true, href: `/inventory/${productId}`, params: { product: { nameRu, nameUz }, day: expiresOn, quantity } };
  });
  await syncNotices(tx, "lot_", notices);
}

/** Обещанный товар просрочился: заказ нельзя отправить, пока не придёт новый. */
async function shortages(tx: Db) {
  const totals = lotTotals(tx, expiredBefore(await getSettings(tx)));
  const rows = await tx
    .select({ orderId: orders.id, number: orders.number, ownerId: orders.ownerId, productId: products.id, nameRu: products.nameRu, nameUz: products.nameUz })
    .from(stockLevels)
    .innerJoin(products, eq(products.id, stockLevels.productId))
    .innerJoin(orderItems, eq(orderItems.productId, products.id))
    .innerJoin(orders, and(eq(orders.id, orderItems.orderId), inArray(orders.status, ["confirmed", "packing"])))
    .leftJoin(totals, eq(totals.productId, products.id))
    .where(sql`${stockLevels.reserved} > coalesce(${totals.fresh}, 0)`);
  const notices = rows.map(({ orderId, number, ownerId, productId, nameRu, nameUz }) => ({
    type: "order_shortage" as const,
    key: `order_shortage:${orderId}:${productId}`,
    admins: true,
    employees: [ownerId],
    href: `/orders/${orderId}`,
    params: { number: orderNumber(number), product: { nameRu, nameUz } },
  }));
  await syncNotices(tx, "order_shortage:", notices);
}

async function overdueDebts(tx: Db) {
  const { overdueDays } = await getSettings(tx);
  const balances = orderBalances(tx);
  const remaining = remainingOf(balances);
  const rows = await tx
    .select({ id: orders.id, number: orders.number, ownerId: orders.ownerId, clientName: clients.fullName, remaining })
    .from(orders)
    .innerJoin(balances, eq(balances.orderId, orders.id))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .where(and(eq(orders.status, "delivered"), lt(orders.deliveredAt, new Date(Date.now() - overdueDays * DAY)), gt(remaining, 0)));
  const notices = rows.map((row) => ({
    type: "debt_overdue" as const,
    key: `debt_overdue:${row.id}`,
    admins: true,
    employees: [row.ownerId],
    href: `/orders/${row.id}`,
    params: { number: orderNumber(row.number), client: row.clientName, amount: row.remaining },
  }));
  await syncNotices(tx, "debt_overdue:", notices);
}

/** Ответственный входит в ключ: после передачи клиента напоминание получит новый, а у прежнего оно закроется. */
async function contacts(tx: Db) {
  const rows = await tx
    .select({ id: clients.id, fullName: clients.fullName, ownerId: clients.ownerId, day: clients.nextContactOn })
    .from(clients)
    .where(and(eq(clients.status, "active"), isNotNull(clients.nextContactOn), lte(clients.nextContactOn, today())));
  const notices = rows.map(({ id, fullName, ownerId, day }) => ({
    type: "contact_due" as const,
    key: `contact_due:${id}:${ownerId}:${day}`,
    employees: [ownerId],
    href: `/clients/${id}`,
    params: { client: fullName },
  }));
  await syncNotices(tx, "contact_due:", notices);
}

/** Наличные у курьера дольше суток. Сдача в кассу закрывает сначала самые старые деньги. */
async function heldCash(tx: Db) {
  const held = [...(await courierCash(tx))].filter(([, amount]) => amount > 0);
  const correction = alias(financeTransactions, "correction");
  const notices = [];
  for (const [courierId, amount] of held) {
    const [courier] = await tx.select({ fullName: employees.fullName }).from(employees).where(eq(employees.id, courierId));
    const taken = await tx
      .select({ id: financeTransactions.id, amount: financeTransactions.paidDelta, createdAt: financeTransactions.createdAt })
      .from(financeTransactions)
      .where(
        and(
          eq(financeTransactions.cashHolderId, courierId),
          gt(financeTransactions.paidDelta, 0),
          // Ошибочную запись отменили, этих денег у курьера не было.
          notExists(tx.select({ id: correction.id }).from(correction).where(and(eq(correction.relatedId, financeTransactions.id), eq(correction.cashHolderId, courierId)))),
        ),
      )
      .orderBy(desc(financeTransactions.seq));
    let left = amount;
    const oldest = taken.find((row) => (left -= row.amount) <= 0);
    if (!oldest || oldest.createdAt.getTime() > Date.now() - DAY) continue;
    notices.push({ type: "cash_held" as const, key: `cash_held:${oldest.id}`, admins: true, href: "/finance/cash", params: { courier: courier?.fullName, amount } });
  }
  await syncNotices(tx, "cash_held:", notices);
}

/** Сгоревшие баллы не входят в баланс сразу, а запись о них появляется здесь. */
async function burnBonuses(tx: Db) {
  const settings = await getSettings(tx);
  for (const clientId of await oldBonusIncome(tx, settings)) {
    await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId)).for("update");
    await moveBonus(tx, { clientId, type: "expire", delta: 0 });
  }
}

/** Быстрый итог по товару обязан совпадать с историей движений и с партиями. */
async function stockTotals(tx: Db) {
  const sum = (column: typeof stockMovements.onHandDelta | typeof stockMovements.reservedDelta | typeof stockMovements.inTransitDelta) => sql`(select coalesce(sum(${column}), 0) from ${stockMovements} where ${stockMovements.productId} = ${stockLevels.productId})`;
  const inLots = sql`(select coalesce(sum(${stockLots.remaining}), 0) from ${stockLots} where ${stockLots.productId} = ${stockLevels.productId})`;
  const rows = await tx
    .select({ id: products.id, nameRu: products.nameRu, nameUz: products.nameUz })
    .from(stockLevels)
    .innerJoin(products, eq(products.id, stockLevels.productId))
    .where(or(ne(stockLevels.onHand, sum(stockMovements.onHandDelta)), ne(stockLevels.onHand, inLots), ne(stockLevels.reserved, sum(stockMovements.reservedDelta)), ne(stockLevels.inTransit, sum(stockMovements.inTransitDelta))))
    .orderBy(asc(products.id));
  for (const { id, nameRu, nameUz } of rows) {
    await notify(tx, { type: "stock_mismatch", key: `stock_mismatch:${id}:${today()}`, admins: true, href: `/inventory/${id}`, params: { product: { nameRu, nameUz } } });
  }
}

/** О чём сообщают, пока это длится. Пока дело не закрыто, запись нужна: по ней видно, что об этом уже сообщили. */
const LASTING: NotificationType[] = ["lot_expired", "lot_expiring", "order_shortage", "debt_overdue", "contact_due", "cash_held"];

/** Непрочитанные остаются, сколько бы им ни было дней. */
const cleanUp = (tx: Db) =>
  tx.delete(notifications).where(and(lt(notifications.readAt, new Date(Date.now() - KEEP_READ_DAYS * DAY)), or(notInArray(notifications.type, LASTING), isClosedNotice)));
