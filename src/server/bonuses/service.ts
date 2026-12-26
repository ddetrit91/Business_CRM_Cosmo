import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "../audit/service";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { findVisibleClient, lockClient } from "../clients/access";
import type { Db } from "../db/client";
import { bonusTransactions, employees, financeTransactions, orderItems, orders, type Order } from "../db/schema";
import { fieldError } from "../errors";
import { balanceOf } from "../finance/ledger";
import { once } from "../idempotency";
import { orderNumber, percentOf } from "../orders/calc";
import { getSettings, type Settings } from "../settings/service";
import { text } from "../validation";
import { burnedPart, clawbackOf, type BonusBasis } from "./calc";

export const adjustBonusInput = z.object({
  delta: z.number("required").int("whole_number").min(-1_000_000_000, "too_big").max(1_000_000_000, "too_big"),
  comment: text(3, 500),
});

/**
 * Баланс и то, что уже сгорело, но ещё не записано. Первыми тратятся старые баллы,
 * поэтому сгорает только то, что поступило раньше срока и не было потрачено.
 */
async function readBalance(tx: Db, clientId: string, { bonusMonths }: Settings) {
  const isOld = sql`${bonusTransactions.createdAt} < now() - make_interval(months => ${bonusMonths})`;
  const [row] = await tx
    .select({
      sum: sql<number>`coalesce(sum(${bonusTransactions.delta}), 0)`.mapWith(Number),
      oldIncome: sql<number>`coalesce(sum(${bonusTransactions.delta}) filter (where ${bonusTransactions.delta} > 0 and ${isOld}), 0)`.mapWith(Number),
      outgo: sql<number>`coalesce(-sum(${bonusTransactions.delta}) filter (where ${bonusTransactions.delta} < 0), 0)`.mapWith(Number),
    })
    .from(bonusTransactions)
    .where(eq(bonusTransactions.clientId, clientId));
  const { sum = 0, oldIncome = 0, outgo = 0 } = row ?? {};
  const expired = Math.max(0, oldIncome - outgo);
  return { balance: sum - expired, expired };
}

export const bonusBalance = async (tx: Db, clientId: string, settings: Settings) => (await readBalance(tx, clientId, settings)).balance;

type Entry = Omit<typeof bonusTransactions.$inferInsert, "id" | "createdAt">;

/** Единственное место, где меняются баллы. Клиент к этому моменту заблокирован. Возвращает новый баланс. */
export async function moveBonus(tx: Db, entry: Entry) {
  const { balance, expired } = await readBalance(tx, entry.clientId, await getSettings(tx));
  if (expired > 0) await tx.insert(bonusTransactions).values({ clientId: entry.clientId, type: "expire", delta: -expired });
  if (entry.delta !== 0) await tx.insert(bonusTransactions).values(entry);
  return balance + entry.delta;
}

/** Клиенты, у которых есть поступления старше срока. Сгорело ли что-то, решит `moveBonus`. */
export async function oldBonusIncome(tx: Db, { bonusMonths }: Settings) {
  const isOld = sql`${bonusTransactions.createdAt} < now() - make_interval(months => ${bonusMonths})`;
  const rows = await tx
    .select({ clientId: bonusTransactions.clientId })
    .from(bonusTransactions)
    .groupBy(bonusTransactions.clientId)
    .having(sql`coalesce(sum(${bonusTransactions.delta}) filter (where ${bonusTransactions.delta} > 0 and ${isOld}), 0) > coalesce(-sum(${bonusTransactions.delta}) filter (where ${bonusTransactions.delta} < 0), 0)`)
    .orderBy(bonusTransactions.clientId);
  return rows.map((row) => row.clientId);
}

/** Сколько клиент заплатил деньгами за товар, который у него остался. */
async function keptNet(tx: Db, orderId: string) {
  const [[sold], [credited]] = await Promise.all([
    tx.select({ value: sql<number>`coalesce(sum(${orderItems.lineNet}), 0)`.mapWith(Number) }).from(orderItems).where(eq(orderItems.orderId, orderId)),
    tx
      .select({ value: sql<number>`coalesce(-sum(${financeTransactions.chargeDelta}), 0)`.mapWith(Number) })
      .from(financeTransactions)
      .where(and(eq(financeTransactions.orderId, orderId), eq(financeTransactions.type, "return_credit"))),
  ]);
  return (sold?.value ?? 0) - (credited?.value ?? 0);
}

/** Всё, от чего зависит корректировка баллов при возврате по этому заказу. */
export async function bonusBasis(tx: Db, order: Pick<Order, "id" | "clientId">): Promise<BonusBasis> {
  const settings = await getSettings(tx);
  const [rows, { expired }, kept] = await Promise.all([
    tx
      .select({ id: bonusTransactions.id, type: bonusTransactions.type, delta: bonusTransactions.delta, orderId: bonusTransactions.orderId, percent: bonusTransactions.percent })
      .from(bonusTransactions)
      .where(eq(bonusTransactions.clientId, order.clientId))
      .orderBy(asc(bonusTransactions.id)),
    readBalance(tx, order.clientId, settings),
    keptNet(tx, order.id),
  ]);
  const accrual = rows.find((row) => row.orderId === order.id && row.type === "accrual");
  if (!accrual) return { isAccrued: false, accrued: 0, burned: 0, percent: settings.bonusAccrualPercent, kept };
  const accrued = rows.reduce((sum, row) => sum + (row.orderId === order.id && (row.type === "accrual" || row.type === "clawback") ? row.delta : 0), 0);
  // Часть баллов могла сгореть, но ещё не записаться.
  const history = expired > 0 ? [...rows, { id: 0, type: "expire", delta: -expired }] : rows;
  return { isAccrued: true, accrued, burned: burnedPart(history, accrual.id), percent: accrual.percent ?? 0, kept };
}

/**
 * После возврата товара: возвращает баллы, которыми за него заплатили, и отзывает лишнее начисление.
 * Потраченные баллы тоже отзываются: баланс уходит в минус и погашается следующими начислениями.
 * Возвращает, сколько баллов отозвано.
 */
export async function recountBonuses(tx: Db, actor: Actor, order: Order, returnId: string, spentBack: number) {
  const entry = { clientId: order.clientId, orderId: order.id, returnId, actorId: actor.id };
  const basis = await bonusBasis(tx, order);
  if (spentBack > 0) await moveBonus(tx, { ...entry, type: "restore", delta: spentBack });
  // Возврат мог погасить остаток долга: тогда заказ оплачен и баллы начисляются впервые.
  if (!basis.isAccrued) {
    await accrueIfDue(tx, actor, order);
    return 0;
  }
  const extra = clawbackOf(basis);
  if (extra > 0) await moveBonus(tx, { ...entry, type: "clawback", delta: -extra });
  return extra;
}

/** Начисляет баллы один раз на заказ: когда он и доставлен, и полностью оплачен. */
export async function accrueIfDue(tx: Db, actor: Actor, order: Order) {
  if (order.status !== "delivered") return 0;
  const { remaining } = await balanceOf(tx, order.id);
  if (remaining > 0) return 0;
  const [already] = await tx
    .select({ id: bonusTransactions.id })
    .from(bonusTransactions)
    .where(and(eq(bonusTransactions.orderId, order.id), eq(bonusTransactions.type, "accrual")));
  if (already) return 0;

  const { bonusAccrualPercent: percent } = await getSettings(tx);
  const delta = percentOf(await keptNet(tx, order.id), percent);
  if (delta > 0) await moveBonus(tx, { clientId: order.clientId, orderId: order.id, type: "accrual", delta, percent, actorId: actor.id });
  return delta;
}

export async function adjustBonus(db: Db, actor: Actor, clientId: string, key: string, input: z.infer<typeof adjustBonusInput>) {
  assertAdmin(actor);
  if (input.delta === 0) throw fieldError("delta", "required");
  return once(db, actor, key, ["bonus", clientId, input], async (tx) => {
    const client = await lockClient(tx, actor, clientId);
    const before = await bonusBalance(tx, client.id, await getSettings(tx));
    if (input.delta < 0 && before + input.delta < 0) throw fieldError("delta", "bonus_not_enough", 409, { available: Math.max(0, before) });
    const balance = await moveBonus(tx, { clientId: client.id, type: "manual", delta: input.delta, comment: input.comment, actorId: actor.id });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "bonus_adjusted",
      entityType: "client",
      entityId: client.id,
      entityName: client.fullName,
      after: { bonusDelta: input.delta, comment: input.comment },
      ip: actor.ip,
    });
    return { balance };
  });
}

/** Баланс и последние операции с остатком после каждой. */
export async function clientBonuses(db: Db, actor: Actor, clientId: string) {
  assertOffice(actor);
  const client = await findVisibleClient(db, actor, clientId);
  const [settings, rows] = await Promise.all([
    getSettings(db),
    db
      .select({
        id: bonusTransactions.id,
        type: bonusTransactions.type,
        delta: bonusTransactions.delta,
        comment: bonusTransactions.comment,
        createdAt: bonusTransactions.createdAt,
        orderId: bonusTransactions.orderId,
        orderNumber: orders.number,
        actorName: employees.fullName,
        balance: sql<number>`sum(${bonusTransactions.delta}) over (order by ${bonusTransactions.id})`.mapWith(Number),
      })
      .from(bonusTransactions)
      .leftJoin(orders, eq(orders.id, bonusTransactions.orderId))
      .leftJoin(employees, eq(employees.id, bonusTransactions.actorId))
      .where(eq(bonusTransactions.clientId, client.id))
      .orderBy(desc(bonusTransactions.id))
      .limit(50),
  ]);
  return {
    balance: await bonusBalance(db, client.id, settings),
    items: rows.map((row) => ({ ...row, orderNumber: row.orderNumber === null ? null : orderNumber(row.orderNumber) })),
  };
}
