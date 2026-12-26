import { photosOf } from "../deliveries/queries";
import { withPoint } from "../clients/service";
import { and, asc, count, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { optionalRange, withinOptional } from "../analytics/period";
import { assertOffice, type Actor } from "../auth/actor";
import { bonusBalance, bonusBasis } from "../bonuses/service";
import { findVisibleClient, visibleTo } from "../clients/access";
import type { Db } from "../db/client";
import { alphabetical, contains, PAGE_SIZE, pageCount } from "../db/query";
import { bonusTransactions, clientAddresses, clients, deliveries, employees, orderEvents, orderItems, orders, products, returnItems, stockLevels, type Order } from "../db/schema";
import { notFound } from "../errors";
import { clientCommitted, clientDebt, creditUsed, isOwed, orderBalances, orderDebtColumns } from "../finance/ledger";
import { matchesNumber, orderTransactions } from "../finance/service";
import { orderOnline } from "../payments/service";
import { orderReturns } from "../returns/queries";
import { returnedQuantities } from "../returns/service";
import { expiredBefore, getSettings } from "../settings/service";
import { availableQuantity, freshLots, lotTotals, pickLots } from "../stock/levels";
import { id, isId, page, search, toPoint } from "../validation";
import { readableBy } from "./access";
import { calculate, orderNumber, paymentStatus, percentOf } from "./calc";

const STATUSES = ["draft", "confirmed", "packing", "shipping", "delivered", "cancelled"] as const;
export const orderFilter = z.object({
  q: search.default(""),
  state: z.enum(["active", "unpaid", "debt", "overdue", ...STATUSES, "all"]).catch("active"),
  owner: id.optional().catch(undefined),
  /** Для доставленных — день доставки, для остальных — день создания. `by=created` — день создания для всех. */
  by: z.enum(["created"]).optional().catch(undefined),
  ...optionalRange,
  page,
});

export async function listOrders(db: Db, actor: Actor, filter: z.infer<typeof orderFilter>, clientId?: string) {
  assertOffice(actor);
  const { overdueDays } = await getSettings(db);
  const overdueBefore = new Date(Date.now() - overdueDays * 86_400_000);
  const balances = orderBalances(db);
  const { charged, received, remaining } = orderDebtColumns(balances);
  const byState = {
    all: undefined,
    active: inArray(orders.status, ["draft", "confirmed", "packing", "shipping"]),
    unpaid: sql`${remaining} > 0`,
    // Долг считается по тем, кого сотрудник ведёт сейчас, как и на главной странице.
    debt: and(sql`${remaining} > 0`, isOwed, visibleTo(actor)),
    overdue: and(sql`${remaining} > 0`, eq(orders.status, "delivered"), lt(orders.deliveredAt, overdueBefore), visibleTo(actor)),
  };
  const { state } = filter;
  const byDelivery = state === "delivered" && filter.by !== "created";
  const where = and(
    readableBy(actor),
    clientId ? eq(orders.clientId, clientId) : undefined,
    filter.owner ? eq(orders.ownerId, filter.owner) : undefined,
    state in byState ? byState[state as keyof typeof byState] : eq(orders.status, state as Order["status"]),
    withinOptional(byDelivery ? orders.deliveredAt : orders.createdAt, filter),
    filter.q ? or(contains([clients.fullName, clients.salon], filter.q), matchesNumber(filter.q)) : undefined,
  );
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: orders.id,
        number: orders.number,
        status: orders.status,
        total: orders.total,
        clientId: clients.id,
        clientName: clients.fullName,
        salon: clients.salon,
        ownerName: employees.fullName,
        createdAt: orders.createdAt,
        charged,
        received,
      })
      .from(orders)
      .innerJoin(clients, eq(clients.id, orders.clientId))
      .innerJoin(employees, eq(employees.id, orders.ownerId))
      .leftJoin(balances, eq(balances.orderId, orders.id))
      .where(where)
      .orderBy(desc(orders.number))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db
      .select({ value: count() })
      .from(orders)
      .innerJoin(clients, eq(clients.id, orders.clientId))
      .leftJoin(balances, eq(balances.orderId, orders.id))
      .where(where),
  ]);
  const value = total?.value ?? 0;
  return {
    items: items.map((row) => ({
      ...row,
      number: orderNumber(row.number),
      payment: row.status === "draft" ? null : paymentStatus(row.charged, row.received),
    })),
    total: value,
    page: filter.page,
    pages: pageCount(value),
  };
}
export type OrderRow = Awaited<ReturnType<typeof listOrders>>["items"][number];

export async function clientOrders(db: Db, actor: Actor, clientId: string, filter: z.infer<typeof orderFilter>) {
  assertOffice(actor);
  const client = await findVisibleClient(db, actor, clientId);
  return listOrders(db, actor, filter, client.id);
}

/** Карточка заказа. Себестоимость и прибыль получает только администратор. */
export async function getOrder(db: Db, actor: Actor, orderId: string) {
  assertOffice(actor);
  const creator = alias(employees, "creator");
  const [found] = isId(orderId)
    ? await db
        .select({ order: orders, client: clients, ownerName: employees.fullName, createdByName: creator.fullName })
        .from(orders)
        .innerJoin(clients, eq(clients.id, orders.clientId))
        .innerJoin(employees, eq(employees.id, orders.ownerId))
        .innerJoin(creator, eq(creator.id, orders.createdBy))
        .where(and(eq(orders.id, orderId), readableBy(actor)))
    : [];
  if (!found) throw notFound();
  const { order, client } = found;
  const isDraft = order.status === "draft";
  const settings = await getSettings(db);

  const [rows, transactions, events, attempts, debt, committed, bonuses, [accrual]] = await Promise.all([
    itemsWithStock(db, order.id, expiredBefore(settings)),
    orderTransactions(db, order.id),
    db
      .select({ id: orderEvents.id, type: orderEvents.type, data: orderEvents.data, comment: orderEvents.comment, createdAt: orderEvents.createdAt, actorName: employees.fullName })
      .from(orderEvents)
      .innerJoin(employees, eq(employees.id, orderEvents.actorId))
      .where(eq(orderEvents.orderId, order.id))
      .orderBy(desc(orderEvents.id)),
    db
      .select({
        id: deliveries.id,
        attempt: deliveries.attempt,
        status: deliveries.status,
        courierName: employees.fullName,
        pickedUpAt: deliveries.pickedUpAt,
        finishedAt: deliveries.finishedAt,
        recipientType: deliveries.recipientType,
        recipientName: deliveries.recipientName,
        proofComment: deliveries.proofComment,
        courierId: deliveries.courierId,
        plannedOn: deliveries.plannedOn,
        plannedFrom: deliveries.plannedFrom,
        plannedTo: deliveries.plannedTo,
        note: deliveries.courierNote,
        failReason: deliveries.failReason,
        failComment: deliveries.failComment,
      })
      .from(deliveries)
      .innerJoin(employees, eq(employees.id, deliveries.courierId))
      .where(eq(deliveries.orderId, order.id))
      .orderBy(desc(deliveries.attempt)),
    clientDebt(db, client.id, order.id),
    clientCommitted(db, client.id, order.id),
    bonusBalance(db, client.id, settings),
    db.select({ delta: bonusTransactions.delta }).from(bonusTransactions).where(and(eq(bonusTransactions.orderId, order.id), eq(bonusTransactions.type, "accrual"))),
  ]);

  // Черновик ещё ничего не обещает, поэтому его цены всегда свежие.
  const priced = calculate(rows.map((row) => ({ ...row, unitPrice: isDraft ? row.salePrice : row.unitPrice })), order);
  const received = transactions.reduce((sum, row) => sum + row.paidDelta, 0);
  const charged = transactions.reduce((sum, row) => sum + row.chargeDelta, 0);
  // Возвращённое пригодным снова на складе и в себестоимость продажи не входит. Повреждённое остаётся расходом.
  const restored = await restoredCost(db, order.id);
  const credited = -transactions.reduce((sum, row) => sum + (row.type === "return_credit" ? row.chargeDelta : 0), 0);
  const cost = priced.lines.reduce((sum, line) => sum + (line.unitCost ?? 0) * line.quantity, 0) - restored;
  const canEdit = actor.role === "admin" || order.ownerId === actor.id;
  const [returned, returnList] = isDraft ? [new Map<string, number>(), []] : await Promise.all([returnedQuantities(db, order.id), orderReturns(db, order.id)]);
  const canReturn = canEdit && order.status === "delivered" && !returnList.some((item) => item.status === "requested" || item.status === "approved") && priced.lines.some((line) => line.quantity > (returned.get(line.id) ?? 0));
  const online = await orderOnline(db, order.id);
  const photos = await photosOf(db, attempts.map((attempt) => attempt.id));

  return {
    id: order.id,
    number: orderNumber(order.number),
    status: order.status,
    version: order.version,
    createdAt: order.createdAt,
    createdByName: found.createdByName,
    ownerName: found.ownerName,
    paymentPlan: order.paymentPlan,
    address: order.address,
    landmark: order.landmark,
    point: toPoint(order),
    comment: order.comment,
    cancelReason: order.cancelReason,
    discountAmount: order.discountAmount,
    bonusSpent: order.bonusSpent,
    deliveryFee: order.deliveryFee,
    itemsTotal: priced.itemsTotal,
    total: priced.total,
    charged,
    received,
    credited,
    remaining: charged - received,
    online,
    payment: isDraft ? null : paymentStatus(charged, received),
    bonusAccrued: accrual?.delta ?? 0,
    bonusExpected: percentOf(priced.lines.reduce((sum, line) => sum + line.lineNet, 0), settings.bonusAccrualPercent),
    client: {
      id: client.id,
      fullName: client.fullName,
      salon: client.salon,
      phone: client.phone,
      /** Заказ мог остаться у прежнего менеджера, которому карточка клиента и его деньги уже закрыты. */
      money: actor.role === "admin" || client.ownerId === actor.id ? { creditLimit: client.creditLimit, debt, committed, bonuses } : null,
    },
    items: priced.lines.map(({ unitCost: _, salePrice: __, ...line }) => ({ ...line, returned: returned.get(line.id) ?? 0 })),
    ...(actor.role === "admin" && order.shippedAt && { cost, profit: priced.total - order.deliveryFee - credited - cost }),
    transactions,
    events,
    deliveries: attempts.map((attempt) => ({ ...attempt, photos: photos.filter((photo) => photo.deliveryId === attempt.id).map((photo) => photo.id) })),
    returns: returnList,
    canReturn,
    /** Для предварительного расчёта возврата в форме заявки. */
    returnBasis: canReturn ? await bonusBasis(db, order) : null,
    canEdit,
  };
}
export type OrderCard = Awaited<ReturnType<typeof getOrder>>;

async function restoredCost(db: Db, orderId: string) {
  const [row] = await db
    .select({ value: sql<number>`coalesce(sum(${returnItems.good} * ${orderItems.unitCost}), 0)`.mapWith(Number) })
    .from(returnItems)
    .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
    .where(eq(orderItems.orderId, orderId));
  return row?.value ?? 0;
}

async function itemsWithStock(db: Db, orderId: string, limit: string | null) {
  const lots = lotTotals(db, limit);
  return db
    .select({
      id: orderItems.id,
      productId: orderItems.productId,
      sku: orderItems.sku,
      nameRu: orderItems.nameRu,
      nameUz: orderItems.nameUz,
      quantity: orderItems.quantity,
      unitPrice: orderItems.unitPrice,
      unitCost: orderItems.unitCost,
      salePrice: products.salePrice,
      available: availableQuantity(lots.fresh),
    })
    .from(orderItems)
    .innerJoin(products, eq(products.id, orderItems.productId))
    .innerJoin(stockLevels, eq(stockLevels.productId, orderItems.productId))
    .leftJoin(lots, eq(lots.productId, orderItems.productId))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.position));
}

/** Всё, что нужно форме заказа: клиенты с адресами и баллами, товары с остатком, ограничения. */
export async function orderFormData(db: Db, actor: Actor) {
  assertOffice(actor);
  const settings = await getSettings(db);
  const lots = lotTotals(db, expiredBefore(settings));
  const visible = db.select({ id: clients.id }).from(clients).where(and(eq(clients.status, "active"), visibleTo(actor)));
  const [people, addresses, goods, balances, used] = await Promise.all([
    db
      .select({ id: clients.id, fullName: clients.fullName, salon: clients.salon, phone: clients.phone, creditLimit: clients.creditLimit })
      .from(clients)
      .where(and(eq(clients.status, "active"), visibleTo(actor)))
      .orderBy(alphabetical(clients.fullName)),
    db
      .select({ id: clientAddresses.id, clientId: clientAddresses.clientId, label: clientAddresses.label, address: clientAddresses.address, landmark: clientAddresses.landmark, latitude: clientAddresses.latitude, longitude: clientAddresses.longitude, isMain: clientAddresses.isMain })
      .from(clientAddresses)
      .innerJoin(clients, eq(clients.id, clientAddresses.clientId))
      .where(and(eq(clients.status, "active"), visibleTo(actor)))
      .orderBy(desc(clientAddresses.isMain), alphabetical(clientAddresses.label)),
    db
      .select({
        id: products.id,
        sku: products.sku,
        nameRu: products.nameRu,
        nameUz: products.nameUz,
        salePrice: products.salePrice,
        available: availableQuantity(lots.fresh),
        nearestExpiry: lots.nearestExpiry,
      })
      .from(products)
      .innerJoin(stockLevels, eq(stockLevels.productId, products.id))
      .leftJoin(lots, eq(lots.productId, products.id))
      .where(eq(products.status, "active"))
      .orderBy(alphabetical(products.nameRu)),
    // Баллы есть лишь у части клиентов, поэтому точный баланс считаем только для них.
    db
      .selectDistinct({ clientId: bonusTransactions.clientId })
      .from(bonusTransactions)
      .innerJoin(clients, eq(clients.id, bonusTransactions.clientId))
      .where(and(eq(clients.status, "active"), visibleTo(actor))),
    creditUsed(db, visible),
  ]);
  const bonuses = new Map(await Promise.all(balances.map(async ({ clientId }) => [clientId, await bonusBalance(db, clientId, settings)] as const)));
  return {
    clients: people.map((client) => ({ ...client, creditUsed: used.get(client.id) ?? 0, bonuses: Math.max(0, bonuses.get(client.id) ?? 0), addresses: addresses.filter((item) => item.clientId === client.id).map(withPoint) })),
    products: goods.map((product) => ({ ...product, nearestExpiry: settings.expiryTracking ? product.nearestExpiry : null })),
    limits: {
      discountPercent: actor.role === "admin" ? 100 : settings.managerDiscountPercent,
      bonusPercent: settings.bonusSpendPercent,
      accrualPercent: settings.bonusAccrualPercent,
    },
  };
}
export type OrderFormData = Awaited<ReturnType<typeof orderFormData>>;

/** Какие партии взять со склада для этого заказа. */
export async function pickList(db: Db, actor: Actor, orderId: string) {
  assertOffice(actor);
  const items = await db
    .select({ productId: orderItems.productId, quantity: orderItems.quantity })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(clients, eq(clients.id, orders.clientId))
    .where(and(eq(orders.id, orderId), readableBy(actor)));
  if (items.length === 0) return [];
  const [{ expiryTracking }, lots] = await Promise.all([getSettings(db), freshLots(db, items.map((item) => item.productId))]);
  return items.flatMap(({ productId, quantity }) =>
    pickLots(lots, productId, quantity).map((lot) => ({ productId, lotNumber: lot.lotNumber, expiresOn: expiryTracking ? lot.expiresOn : null, quantity: lot.quantity })),
  );
}

export async function listCouriers(db: Db, actor: Actor) {
  assertOffice(actor);
  return db
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .where(and(eq(employees.jobType, "courier"), eq(employees.status, "active")))
    .orderBy(alphabetical(employees.fullName));
}

/** Для главной страницы: сколько заказов ждёт действия. */
export async function orderSummary(db: Db, actor: Actor) {
  assertOffice(actor);
  const balances = orderBalances(db);
  const { remaining } = orderDebtColumns(balances);
  const own = actor.role === "admin" ? undefined : eq(orders.ownerId, actor.id);
  const [row] = await db
    .select({
      draft: sql<number>`count(*) filter (where ${orders.status} = 'draft')`.mapWith(Number),
      confirmed: sql<number>`count(*) filter (where ${orders.status} = 'confirmed')`.mapWith(Number),
      packing: sql<number>`count(*) filter (where ${orders.status} = 'packing')`.mapWith(Number),
      shipping: sql<number>`count(*) filter (where ${orders.status} = 'shipping')`.mapWith(Number),
      toRefund: sql<number>`count(*) filter (where ${remaining} < 0)`.mapWith(Number),
    })
    .from(orders)
    .leftJoin(balances, eq(balances.orderId, orders.id))
    .where(own);
  return row ?? { draft: 0, confirmed: 0, packing: 0, shipping: 0, toRefund: 0 };
}
