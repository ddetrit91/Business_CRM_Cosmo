// Вымышленные продажи за последние два месяца, чтобы дашборд и аналитику было на чём посмотреть.
import { and, eq, gt, inArray, lt, max, sql } from "drizzle-orm";
import type { Actor } from "../src/server/auth/actor";
import { addDays, today } from "../src/server/dates";
import type { Db } from "../src/server/db/client";
import { clients, deliveries, notifications, orderItems, orders, products, returnItems, stockLevels, stockLots, stockReceiptItems } from "../src/server/db/schema";
import { completeDelivery } from "../src/server/deliveries/service";
import { addPayment, addRefund } from "../src/server/finance/service";
import { cancelOrder, confirmOrder, createOrder, packOrder, shipOrder } from "../src/server/orders/service";
import { approveReturn, completeReturn, createReturn } from "../src/server/returns/service";
import { syncStockAlerts } from "../src/server/stock/levels";
import { createReceipt } from "../src/server/stock/service";

const FIRST_DAY = 74;
const SALES = 42;
const BASKETS: Record<string, number>[] = [
  { "PL-030": 1, "MS-010": 2 },
  { "SR-140": 2 },
  { "CR-SPF": 2, "TL-100": 1 },
  { "SR-101": 1, "CR-050": 1 },
  { "MS-010": 3 },
  { "PL-070": 1, "SR-140": 1 },
  { "SR-220": 2, "TL-100": 2 },
  { "CR-050": 2 },
  { "MS-025": 2, "CR-SPF": 1 },
  { "PL-030": 2, "SR-101": 2, "TL-100": 1 },
];
const PHONES = ["+998000000101", "+998000000102", "+998000000104", "+998000000101", "+998000000103", "+998000000102", "+998000000105"];

type Sale = { age: number; phone: string; items: Record<string, number>; outcome: "sold" | "cancelled" | "returned"; fee: number };

/** Ближе к сегодняшнему дню заказов больше: продажи растут. Набор всегда один и тот же. */
const HISTORY: Sale[] = Array.from({ length: SALES }, (_, index) => ({
  age: Math.max(2, Math.round((FIRST_DAY - 4) * (1 - (index / SALES) ** 0.8))),
  phone: PHONES[(index * 3) % PHONES.length]!,
  items: BASKETS[(index * 7) % BASKETS.length]!,
  outcome: index % 14 === 9 ? "cancelled" : index % 13 === 6 ? "returned" : "sold",
  fee: index % 4 === 0 ? 30_000 : 0,
}));

/** Всё или ничего. Работает только с демонстрационными товарами и клиентами и только если старых заказов ещё нет. */
export async function seedHistory(db: Db, admin: Actor, courierId: string) {
  const people = new Map((await db.select().from(clients).where(and(inArray(clients.phone, PHONES), eq(clients.status, "active")))).map((row) => [row.phone, row]));
  const skus = [...new Set(BASKETS.flatMap((basket) => Object.keys(basket)))];
  const goods = new Map((await db.select().from(products).where(and(inArray(products.sku, skus), eq(products.status, "active")))).map((row) => [row.sku, row]));
  const [old] = await db.select({ id: orders.id }).from(orders).where(lt(orders.createdAt, new Date(Date.now() - 14 * 86_400_000))).limit(1);
  if (old || skus.some((sku) => !goods.has(sku)) || PHONES.some((phone) => !people.has(phone))) return false;

  await db.transaction(async (tx) => {
    const [last] = await tx.select({ id: max(notifications.id) }).from(notifications);
    const receiptId = await receiveSold(tx, admin, goods);
    for (const [index, sale] of HISTORY.entries()) await sell(tx, admin, courierId, index, sale, people.get(sale.phone)!.id, goods);
    await finishReceipt(tx, receiptId);
    // О том, что было два месяца назад, никому сообщать не нужно.
    await tx.delete(notifications).where(gt(notifications.id, last?.id ?? 0));
    await tx.update(stockLevels).set({ alert: null });
    await syncStockAlerts(tx);
    await tx
      .update(clients)
      .set({ createdAt: sql`${clients.createdAt} - make_interval(days => ${FIRST_DAY})` })
      .where(inArray(clients.phone, PHONES.slice(0, 3)));
  });
  return true;
}

type Goods = Map<string, typeof products.$inferSelect>;

/** Приход ровно на проданное количество: текущий остаток не меняется. Срок ставится ближайший, чтобы продажи шли из этой партии. */
async function receiveSold(tx: Db, admin: Actor, goods: Goods) {
  const items = [...goods].map(([sku, product]) => ({
    productId: product.id,
    quantity: HISTORY.filter((sale) => sale.outcome !== "cancelled").reduce((total, sale) => total + (sale.items[sku] ?? 0), 0),
    unitCost: product.averageCost || Math.round(product.salePrice * 0.55),
    lotNumber: null,
    expiresOn: product.tracksExpiry ? today() : null,
  }));
  return (await createReceipt(tx, admin, "demo-history", { receivedOn: addDays(today(), -FIRST_DAY), comment: "Поставка", items: items.filter((item) => item.quantity > 0) })).id;
}

async function finishReceipt(tx: Db, receiptId: string) {
  const expiresOn = addDays(today(), 240);
  const rows = await tx.select({ id: stockReceiptItems.id }).from(stockReceiptItems).where(and(eq(stockReceiptItems.receiptId, receiptId), sql`${stockReceiptItems.expiresOn} is not null`));
  const ids = rows.map((row) => row.id);
  await tx.update(stockLots).set({ expiresOn }).where(inArray(stockLots.receiptItemId, ids));
  await withoutHistoryLock(tx, async () => {
    await tx.update(stockReceiptItems).set({ expiresOn }).where(inArray(stockReceiptItems.id, ids));
    await tx.execute(sql`update stock_receipts set created_at = created_at - make_interval(days => ${FIRST_DAY}) where id = ${receiptId}`);
    await tx.execute(sql`update stock_movements set created_at = created_at - make_interval(days => ${FIRST_DAY}) where receipt_id = ${receiptId}`);
  });
}

/** Проводит заказ теми же действиями, что и сотрудник, и переносит его в прошлое. */
async function sell(tx: Db, admin: Actor, courierId: string, index: number, { age, items, outcome, fee }: Sale, clientId: string, goods: Goods) {
  const key = (step: string) => `demo-history-${index}-${step}`;
  const { id } = await createOrder(tx, admin, key("create"), {
    clientId,
    items: Object.entries(items).map(([sku, quantity]) => ({ productId: goods.get(sku)!.id, quantity })),
    paymentPlan: "prepaid",
    bonusSpent: 0,
    deliveryFee: fee,
    discountAmount: 0,
    address: "Ташкент, улица Примерная, 12",
    landmark: null,
    point: null,
    comment: null,
  });
  const current = async () => (await tx.select().from(orders).where(eq(orders.id, id)))[0]!;
  const draft = await current();
  await confirmOrder(tx, admin, id, key("confirm"), { version: draft.version, total: draft.total });
  if (outcome === "cancelled") {
    await cancelOrder(tx, admin, id, key("cancel"), { version: (await current()).version, reason: "Клиент передумал" });
    return shift(tx, id, age);
  }
  await addPayment(tx, admin, id, key("pay"), { amount: draft.total, method: index % 3 === 0 ? "card_terminal" : "bank_transfer", comment: null });
  await packOrder(tx, admin, id, key("pack"), { version: (await current()).version });
  await shipOrder(tx, admin, id, key("ship"), { version: (await current()).version, courierId, note: null });
  const [delivery] = await tx.select().from(deliveries).where(eq(deliveries.orderId, id));
  await completeDelivery(tx, admin, delivery!.id, key("complete"), { recipientType: "client", recipientName: null, received: 0, method: "cash", comment: null });
  if (outcome === "returned") await giveBack(tx, admin, id, key);
  await shift(tx, id, age);
}

async function giveBack(tx: Db, admin: Actor, orderId: string, key: (step: string) => string) {
  const [line] = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(orderItems.position).limit(1);
  const { id } = await createReturn(tx, admin, key("return"), { orderId, reason: "damaged", comment: null, items: [{ orderItemId: line!.id, quantity: 1 }] });
  await approveReturn(tx, admin, id, key("approve"));
  const [item] = await tx.select().from(returnItems).where(eq(returnItems.returnId, id));
  // Повреждённый товар сразу списывается, поэтому остаток после истории прежний.
  const { toRefund } = await completeReturn(tx, admin, id, key("accept"), { items: [{ id: item!.id, good: 0, damaged: 1 }] });
  if (toRefund > 0) await addRefund(tx, admin, orderId, key("refund"), { amount: toRefund, method: "bank_transfer", comment: null });
}

/** История неизменяема, и в работе её даты никто не трогает. Здесь это нужно один раз, чтобы разложить примеры по дням. */
async function shift(tx: Db, orderId: string, days: number) {
  const back = (column: string) => `${column} = ${column} - interval '${days} days'`;
  const byOrder: Record<string, string[]> = {
    order_events: ["created_at"],
    finance_transactions: ["created_at"],
    stock_movements: ["created_at"],
    bonus_transactions: ["created_at"],
    deliveries: ["created_at", "picked_up_at", "finished_at"],
    returns: ["created_at", "approved_at", "closed_at"],
  };
  await withoutHistoryLock(tx, async () => {
    await tx.execute(sql`update orders set ${sql.raw(["created_at", "updated_at", "confirmed_at", "shipped_at", "delivered_at", "cancelled_at"].map(back).join(", "))} where id = ${orderId}`);
    for (const [table, columns] of Object.entries(byOrder)) await tx.execute(sql`update ${sql.raw(table)} set ${sql.raw(columns.map(back).join(", "))} where order_id = ${orderId}`);
    await tx.execute(sql`update deliveries set planned_on = planned_on - ${days}::int where order_id = ${orderId}`);
    await tx.execute(sql`update audit_log set created_at = created_at - make_interval(days => ${days}) where entity_id = ${orderId}`);
  });
}

async function withoutHistoryLock(tx: Db, task: () => Promise<unknown>) {
  await tx.execute(sql`set local session_replication_role = replica`);
  await task();
  await tx.execute(sql`set local session_replication_role = origin`);
}
