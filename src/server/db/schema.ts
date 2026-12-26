import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const employeeRole = pgEnum("employee_role", ["admin", "employee"]);
export const jobType = pgEnum("job_type", ["manager", "courier"]);
export const employeeStatus = pgEnum("employee_status", ["active", "blocked"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    position: text("position").notNull(),
    phone: text("phone"),
    /** Всегда в нижнем регистре, поэтому «Admin» и «admin» — один логин. */
    login: text("login").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: employeeRole("role").notNull(),
    jobType: jobType("job_type"),
    status: employeeStatus("status").notNull().default("active"),
    locale: text("locale").notNull().default("ru"),
    theme: text("theme").notNull().default("system"),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("employees_login_lowercase", sql`${t.login} = lower(${t.login})`),
    check("employees_job_type_matches_role", sql`(${t.role} = 'admin') = (${t.jobType} is null)`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 от токена. Сам токен есть только в cookie сотрудника. */
    tokenHash: text("token_hash").primaryKey(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_employee_idx").on(t.employeeId)],
);

export const loginThrottle = pgTable("login_throttle", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }).notNull(),
  blockedUntil: timestamp("blocked_until", { withTimezone: true }),
});

/** Только добавление и чтение: изменение и удаление запрещает триггер в базе. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => employees.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    entityName: text("entity_name"),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_created_idx").on(t.createdAt)],
);

export const recordStatus = pgEnum("record_status", ["active", "archived"]);
export const movementType = pgEnum("movement_type", [
  "receipt",
  "reserve",
  "release",
  "shipment",
  "sale",
  "delivery_return",
  "customer_return",
  "write_off",
  "adjustment",
]);
/** О чём администраторам уже сообщили: мало товара или он закончился. */
export const stockAlert = pgEnum("stock_alert", ["low", "out"]);
export const writeOffReason = pgEnum("write_off_reason", ["damaged", "expired", "lost", "other"]);

const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
/** Точка на карте: либо обе координаты, либо ни одной. */
const mapPoint = () => ({ latitude: doublePrecision("latitude"), longitude: doublePrecision("longitude") });
const pointCheck = (name: string, t: Record<"latitude" | "longitude", AnyPgColumn>) =>
  check(
    name,
    sql`(${t.latitude} is null) = (${t.longitude} is null) and (${t.latitude} is null or (${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180))`,
  );
/** Целое число сумов. */
const money = (name: string) => bigint(name, { mode: "number" });

/** Только изменённые настройки. Значения по умолчанию — в `settings/service.ts`. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

/** Первый ответ на действие с товаром или деньгами. Повтор с тем же ключом получает его же. */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    response: jsonb("response"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.key] })],
);

export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  nameRu: text("name_ru").notNull().unique(),
  nameUz: text("name_uz").notNull(),
  createdAt: createdAt(),
});

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Всегда заглавными, поэтому «pl-01» и «PL-01» — один артикул. */
    sku: text("sku").notNull().unique(),
    nameRu: text("name_ru").notNull(),
    nameUz: text("name_uz").notNull(),
    description: text("description"),
    categoryId: uuid("category_id").notNull().references(() => categories.id),
    salePrice: money("sale_price").notNull(),
    /** Себестоимость. Отдаётся только администратору. */
    averageCost: money("average_cost").notNull().default(0),
    minStock: integer("min_stock").notNull().default(0),
    tracksExpiry: boolean("tracks_expiry").notNull().default(true),
    status: recordStatus("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("products_category_idx").on(t.categoryId),
    check("products_sku_uppercase", sql`${t.sku} = upper(${t.sku})`),
    check("products_not_negative", sql`${t.salePrice} >= 0 and ${t.averageCost} >= 0 and ${t.minStock} >= 0`),
  ],
);

export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id").notNull().references(() => products.id),
    isMain: boolean("is_main").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("product_images_product_idx").on(t.productId),
    uniqueIndex("product_images_one_main").on(t.productId).where(sql`${t.isMain}`),
  ],
);

/** Только добавление и чтение. */
export const priceHistory = pgTable(
  "price_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id").notNull().references(() => products.id),
    oldPrice: money("old_price"),
    newPrice: money("new_price").notNull(),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [index("price_history_product_idx").on(t.productId, t.createdAt)],
);

/** Быстрый итог по товару. Меняется только вместе с записью в `stock_movements`. */
export const stockLevels = pgTable(
  "stock_levels",
  {
    productId: uuid("product_id").primaryKey().references(() => products.id),
    onHand: integer("on_hand").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    /** Выдано курьерам, клиенты ещё не получили. В `onHand` не входит. */
    inTransit: integer("in_transit").notNull().default(0),
    alert: stockAlert("alert"),
  },
  (t) => [check("stock_levels_consistent", sql`${t.reserved} >= 0 and ${t.reserved} <= ${t.onHand} and ${t.inTransit} >= 0`)],
);

/** Только добавление и чтение: ошибка исправляется корректировкой. */
export const stockReceipts = pgTable("stock_receipts", {
  id: uuid("id").primaryKey().defaultRandom(),
  number: integer("number").notNull().unique().generatedAlwaysAsIdentity(),
  receivedOn: date("received_on").notNull(),
  comment: text("comment"),
  actorId: uuid("actor_id").notNull().references(() => employees.id),
  createdAt: createdAt(),
});

export const stockReceiptItems = pgTable(
  "stock_receipt_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    receiptId: uuid("receipt_id").notNull().references(() => stockReceipts.id),
    productId: uuid("product_id").notNull().references(() => products.id),
    quantity: integer("quantity").notNull(),
    unitCost: money("unit_cost").notNull(),
    expiresOn: date("expires_on"),
    lotNumber: text("lot_number"),
  },
  (t) => [
    index("stock_receipt_items_receipt_idx").on(t.receiptId),
    check("stock_receipt_items_valid", sql`${t.quantity} > 0 and ${t.unitCost} >= 0`),
  ],
);

export const stockLots = pgTable(
  "stock_lots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id").notNull().references(() => products.id),
    receiptItemId: uuid("receipt_item_id").notNull().references(() => stockReceiptItems.id),
    /** Последний день, когда товар ещё можно продать. */
    expiresOn: date("expires_on"),
    lotNumber: text("lot_number"),
    remaining: integer("remaining").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_lots_product_idx").on(t.productId, t.expiresOn),
    check("stock_lots_not_negative", sql`${t.remaining} >= 0`),
  ],
);

/** Только добавление и чтение. Сумма движений товара равна его остатку, резерву и количеству в пути. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    /** По нему видно порядок записей, сделанных в одной транзакции. */
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    productId: uuid("product_id").notNull().references(() => products.id),
    lotId: uuid("lot_id").references(() => stockLots.id),
    type: movementType("type").notNull(),
    onHandDelta: integer("on_hand_delta").notNull().default(0),
    reservedDelta: integer("reserved_delta").notNull().default(0),
    inTransitDelta: integer("in_transit_delta").notNull().default(0),
    receiptId: uuid("receipt_id").references(() => stockReceipts.id),
    orderId: uuid("order_id").references(() => orders.id),
    returnId: uuid("return_id").references(() => returns.id),
    reason: writeOffReason("reason"),
    comment: text("comment"),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("stock_movements_product_idx").on(t.productId, t.id),
    check("stock_movements_not_empty", sql`${t.onHandDelta} <> 0 or ${t.reservedDelta} <> 0 or ${t.inTransitDelta} <> 0`),
    check("stock_movements_lot_known", sql`(${t.onHandDelta} = 0 and ${t.inTransitDelta} = 0) or ${t.lotId} is not null`),
    check("stock_movements_write_off_reason", sql`(${t.type} = 'write_off') = (${t.reason} is not null)`),
  ],
);

export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fullName: text("full_name").notNull(),
    specialization: text("specialization"),
    salon: text("salon"),
    /** Язык, на котором с клиентом говорят. */
    language: text("language").notNull().default("ru"),
    /** Всегда +998XXXXXXXXX. */
    phone: text("phone").notNull().unique(),
    extraPhone: text("extra_phone"),
    messenger: text("messenger"),
    notes: text("notes"),
    nextContactOn: date("next_contact_on"),
    ownerId: uuid("owner_id").notNull().references(() => employees.id),
    creditLimit: money("credit_limit").notNull().default(0),
    status: recordStatus("status").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("clients_owner_idx").on(t.ownerId, t.status),
    check("clients_phone_format", sql`${t.phone} ~ '^\\+998[0-9]{9}$'`),
    check("clients_credit_limit_not_negative", sql`${t.creditLimit} >= 0`),
  ],
);

export const clientAddresses = pgTable(
  "client_addresses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id").notNull().references(() => clients.id),
    label: text("label").notNull(),
    address: text("address").notNull(),
    landmark: text("landmark"),
    ...mapPoint(),
    isMain: boolean("is_main").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    pointCheck("client_addresses_point", t),
    index("client_addresses_client_idx").on(t.clientId),
    uniqueIndex("client_addresses_one_main").on(t.clientId).where(sql`${t.isMain}`),
  ],
);

/** Кто и когда отвечал за клиента. Только добавление и чтение. */
export const clientAssignments = pgTable(
  "client_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id").notNull().references(() => clients.id),
    fromId: uuid("from_id").references(() => employees.id),
    toId: uuid("to_id").notNull().references(() => employees.id),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [index("client_assignments_client_idx").on(t.clientId, t.createdAt)],
);

export const orderStatus = pgEnum("order_status", ["draft", "confirmed", "packing", "shipping", "delivered", "cancelled"]);
export const orderSource = pgEnum("order_source", ["employee", "portal"]);
export const paymentPlan = pgEnum("payment_plan", ["prepaid", "cash_on_delivery", "credit"]);
export const paymentMethod = pgEnum("payment_method", ["cash", "card_terminal", "bank_transfer", "online"]);
export const financeType = pgEnum("finance_type", [
  "charge",
  "charge_adjustment",
  "charge_reversal",
  "return_credit",
  "payment",
  "refund",
  "correction",
]);
export const bonusType = pgEnum("bonus_type", ["accrual", "spend", "restore", "clawback", "expire", "manual"]);
export const deliveryStatus = pgEnum("delivery_status", ["assigned", "in_transit", "delivered", "failed", "returned", "cancelled"]);
export const failReason = pgEnum("delivery_fail_reason", ["no_answer", "refused", "wrong_address", "no_money", "other"]);
export const recipientType = pgEnum("recipient_type", ["client", "other"]);
export const orderEventType = pgEnum("order_event_type", [
  "confirmed",
  "changed",
  "packing",
  "shipped",
  "delivered",
  "cancelled",
  "payment",
  "refund",
  "correction",
  "transferred",
  "delivery_assigned",
  "delivery_unassigned",
  "delivery_failed",
  "delivery_returned",
  "return_requested",
  "return_approved",
  "return_rejected",
  "return_completed",
  "online_link",
  "online_failed",
  "online_refund_failed",
]);
export const onlineStatus = pgEnum("online_payment_status", ["creating", "active", "processing", "succeeded", "failed", "expired", "closed"]);
export const refundStatus = pgEnum("refund_status", ["pending", "succeeded", "failed"]);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").notNull().unique().generatedAlwaysAsIdentity(),
    clientId: uuid("client_id").notNull().references(() => clients.id),
    ownerId: uuid("owner_id").notNull().references(() => employees.id),
    createdBy: uuid("created_by").notNull().references(() => employees.id),
    source: orderSource("source").notNull().default("employee"),
    status: orderStatus("status").notNull().default("draft"),
    itemsTotal: money("items_total").notNull(),
    discountAmount: money("discount_amount").notNull().default(0),
    bonusSpent: money("bonus_spent").notNull().default(0),
    deliveryFee: money("delivery_fee").notNull().default(0),
    total: money("total").notNull(),
    paymentPlan: paymentPlan("payment_plan").notNull(),
    /** Адрес на момент заказа: правка карточки клиента его не меняет. */
    address: text("address"),
    landmark: text("landmark"),
    ...mapPoint(),
    comment: text("comment"),
    cancelReason: text("cancel_reason"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Растёт при каждом изменении. Действие со старым номером отклоняется. */
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    pointCheck("orders_point", t),
    index("orders_owner_idx").on(t.ownerId, t.status, t.createdAt),
    index("orders_client_idx").on(t.clientId, t.createdAt),
    check("orders_not_negative", sql`${t.discountAmount} >= 0 and ${t.bonusSpent} >= 0 and ${t.deliveryFee} >= 0 and ${t.total} >= 0`),
    check("orders_total_matches", sql`${t.total} = ${t.itemsTotal} - ${t.discountAmount} - ${t.bonusSpent} + ${t.deliveryFee}`),
    check("orders_cancel_reason", sql`(${t.status} = 'cancelled') = (${t.cancelReason} is not null)`),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    productId: uuid("product_id").notNull().references(() => products.id),
    position: integer("position").notNull(),
    sku: text("sku").notNull(),
    nameRu: text("name_ru").notNull(),
    nameUz: text("name_uz").notNull(),
    quantity: integer("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    lineTotal: money("line_total").notNull(),
    /** Сколько за эту строку платят деньгами и сколько баллами. По ним считается возврат. */
    lineNet: money("line_net").notNull(),
    lineBonus: money("line_bonus").notNull(),
    /** Себестоимость на момент отправки. Отдаётся только администратору. */
    unitCost: money("unit_cost"),
  },
  (t) => [
    uniqueIndex("order_items_one_product").on(t.orderId, t.productId),
    index("order_items_product_idx").on(t.productId),
    check("order_items_valid", sql`${t.quantity} > 0 and ${t.unitPrice} >= 0 and ${t.lineNet} >= 0 and ${t.lineBonus} >= 0`),
    check("order_items_total_matches", sql`${t.lineTotal} = ${t.quantity} * ${t.unitPrice}`),
  ],
);

/** Лента заказа. Только добавление и чтение. */
export const orderEvents = pgTable(
  "order_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    type: orderEventType("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    comment: text("comment"),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId, t.id)],
);

/** Одна попытка доставки. Сумма к получению не хранится: она всегда считается по деньгам заказа. */
export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    attempt: integer("attempt").notNull(),
    courierId: uuid("courier_id").notNull().references(() => employees.id),
    status: deliveryStatus("status").notNull(),
    plannedOn: date("planned_on").notNull(),
    /** Удобное время вида «10:00». Можно указать только одну границу. */
    plannedFrom: text("planned_from"),
    plannedTo: text("planned_to"),
    courierNote: text("courier_note"),
    /** Адрес на момент передачи курьеру. До неё берётся из заказа, потому что его ещё могут изменить. */
    address: text("address"),
    landmark: text("landmark"),
    ...mapPoint(),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    recipientType: recipientType("recipient_type"),
    recipientName: text("recipient_name"),
    proofComment: text("proof_comment"),
    failReason: failReason("fail_reason"),
    failComment: text("fail_comment"),
    createdAt: createdAt(),
  },
  (t) => [
    pointCheck("deliveries_point", t),
    uniqueIndex("deliveries_attempt").on(t.orderId, t.attempt),
    uniqueIndex("deliveries_one_open").on(t.orderId).where(sql`${t.status} in ('assigned', 'in_transit', 'failed')`),
    index("deliveries_courier_idx").on(t.courierId, t.status),
    index("deliveries_day_idx").on(t.plannedOn),
    check("deliveries_fail_reason", sql`(${t.status} in ('failed', 'returned')) = (${t.failReason} is not null)`),
  ],
);

/** Фото упаковки на месте передачи. Файлы лежат в закрытой папке. */
export const deliveryPhotos = pgTable(
  "delivery_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [index("delivery_photos_delivery_idx").on(t.deliveryId)],
);

export const returnStatus = pgEnum("return_status", ["requested", "approved", "rejected", "completed"]);
export const returnReason = pgEnum("return_reason", ["damaged", "wrong_item", "not_needed", "other"]);

/** Возврат товара по доставленному заказу. Деньги, баллы и склад меняются только при завершении. */
export const returns = pgTable(
  "returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").notNull().unique().generatedAlwaysAsIdentity(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    status: returnStatus("status").notNull().default("requested"),
    reason: returnReason("reason").notNull(),
    comment: text("comment"),
    createdBy: uuid("created_by").notNull().references(() => employees.id),
    approvedBy: uuid("approved_by").references(() => employees.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    closedBy: uuid("closed_by").references(() => employees.id),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    rejectReason: text("reject_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("returns_order_idx").on(t.orderId),
    uniqueIndex("returns_one_open").on(t.orderId).where(sql`${t.status} in ('requested', 'approved')`),
    check("returns_reject_reason", sql`(${t.status} = 'rejected') = (${t.rejectReason} is not null)`),
    check("returns_closed", sql`(${t.status} in ('rejected', 'completed')) = (${t.closedAt} is not null)`),
  ],
);

/** Итог по товару записывается один раз, когда его приняли. */
export const returnItems = pgTable(
  "return_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    returnId: uuid("return_id").notNull().references(() => returns.id),
    orderItemId: uuid("order_item_id").notNull().references(() => orderItems.id),
    /** Сколько клиент хочет вернуть. Принять можно меньше. */
    quantity: integer("quantity").notNull(),
    good: integer("good").notNull().default(0),
    damaged: integer("damaged").notNull().default(0),
    /** Доля денег и баллов, которая приходится на принятый товар. */
    net: money("net").notNull().default(0),
    bonus: money("bonus").notNull().default(0),
  },
  (t) => [
    uniqueIndex("return_items_one_line").on(t.returnId, t.orderItemId),
    index("return_items_order_item_idx").on(t.orderItemId),
    check("return_items_valid", sql`${t.quantity} > 0 and ${t.good} >= 0 and ${t.damaged} >= 0 and ${t.good} + ${t.damaged} <= ${t.quantity} and ${t.net} >= 0 and ${t.bonus} >= 0`),
  ],
);

/**
 * Деньги по заказам. Только добавление и чтение: ошибка исправляется обратной записью.
 * Начислено — сумма `charge_delta`, получено — сумма `paid_delta`, остаток — их разница.
 */
export const financeTransactions = pgTable(
  "finance_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Порядок записей, сделанных в одной транзакции. */
    seq: bigint("seq", { mode: "number" }).notNull().unique().generatedAlwaysAsIdentity(),
    type: financeType("type").notNull(),
    chargeDelta: money("charge_delta").notNull().default(0),
    paidDelta: money("paid_delta").notNull().default(0),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    clientId: uuid("client_id").notNull().references(() => clients.id),
    method: paymentMethod("method"),
    /** Курьер, у которого остались наличные. Пусто — деньги в кассе или на счёте. */
    cashHolderId: uuid("cash_holder_id").references(() => employees.id),
    /** Какую операцию исправляет эта запись. */
    relatedId: uuid("related_id"),
    returnId: uuid("return_id").references(() => returns.id),
    /** Номер платежа или возврата у платёжной системы. Уникален, поэтому одну оплату нельзя записать дважды. */
    externalId: text("external_id").unique(),
    comment: text("comment"),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("finance_transactions_order_idx").on(t.orderId),
    index("finance_transactions_client_idx").on(t.clientId, t.seq),
    index("finance_transactions_holder_idx").on(t.cashHolderId).where(sql`${t.cashHolderId} is not null`),
    uniqueIndex("finance_transactions_reversed_once").on(t.relatedId).where(sql`${t.type} = 'correction'`),
    uniqueIndex("finance_transactions_one_credit").on(t.returnId).where(sql`${t.type} = 'return_credit'`),
    check("finance_transactions_one_side", sql`(${t.chargeDelta} = 0) <> (${t.paidDelta} = 0)`),
    check("finance_transactions_method", sql`${t.type} not in ('payment', 'refund') or ${t.method} is not null`),
    check("finance_transactions_cash", sql`${t.cashHolderId} is null or ${t.method} = 'cash'`),
  ],
);

/** Ссылка на онлайн-оплату. Деньги считаются полученными, только когда появилась запись `payment`. */
export const onlinePayments = pgTable(
  "online_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    amount: money("amount").notNull(),
    status: onlineStatus("status").notNull().default("creating"),
    /** Номер страницы оплаты у платёжной системы. */
    externalId: text("external_id").unique(),
    /** Номер самого платежа. По нему деньги возвращают. */
    paymentRef: text("payment_ref").unique(),
    url: text("url"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Код последней неудачи: недостаточно средств, карта отклонена и так далее. */
    problem: text("problem"),
    createdBy: uuid("created_by").notNull().references(() => employees.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("online_payments_order_idx").on(t.orderId),
    uniqueIndex("online_payments_one_open").on(t.orderId).where(sql`${t.status} in ('creating', 'active', 'processing')`),
    check("online_payments_positive", sql`${t.amount} > 0`),
  ],
);

/** Возврат денег через платёжную систему. Запись `refund` в финансах появляется, когда она подтвердила возврат. */
export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    onlinePaymentId: uuid("online_payment_id").notNull().references(() => onlinePayments.id),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    amount: money("amount").notNull(),
    status: refundStatus("status").notNull().default("pending"),
    externalId: text("external_id").unique(),
    comment: text("comment"),
    problem: text("problem"),
    createdBy: uuid("created_by").notNull().references(() => employees.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("refunds_order_idx").on(t.orderId), index("refunds_payment_idx").on(t.onlinePaymentId), check("refunds_positive", sql`${t.amount} > 0`)],
);

/** Обработанные сообщения платёжной системы. Повтор того же сообщения ничего не меняет. */
export const providerEvents = pgTable("payment_provider_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  createdAt: createdAt(),
});

/** Курьер сдал наличные в кассу. Только добавление и чтение. */
export const cashHandovers = pgTable(
  "cash_handovers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courierId: uuid("courier_id").notNull().references(() => employees.id),
    amount: money("amount").notNull(),
    comment: text("comment"),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [index("cash_handovers_courier_idx").on(t.courierId), check("cash_handovers_positive", sql`${t.amount} > 0`)],
);

/** Только добавление и чтение. Баланс клиента равен сумме операций. */
export const bonusTransactions = pgTable(
  "bonus_transactions",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    clientId: uuid("client_id").notNull().references(() => clients.id),
    orderId: uuid("order_id").references(() => orders.id),
    returnId: uuid("return_id").references(() => returns.id),
    type: bonusType("type").notNull(),
    delta: money("delta").notNull(),
    /** Процент начисления. По нему же баллы отзываются при возврате. */
    percent: integer("percent"),
    comment: text("comment"),
    /** Пусто у сгорания: его записывает система. */
    actorId: uuid("actor_id").references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("bonus_transactions_client_idx").on(t.clientId, t.id),
    uniqueIndex("bonus_transactions_one_accrual").on(t.orderId).where(sql`${t.type} = 'accrual'`),
    check("bonus_transactions_not_empty", sql`${t.delta} <> 0`),
  ],
);

/** Текст хранится шаблоном: сотрудник видит его на своём языке. */
export const notifications = pgTable(
  "notifications",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    type: text("type").notNull(),
    params: jsonb("params").$type<Record<string, unknown>>().notNull(),
    href: text("href").notNull(),
    /** Одно событие — одно уведомление на получателя. */
    eventKey: text("event_key").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("notifications_once").on(t.employeeId, t.eventKey),
    index("notifications_employee_idx").on(t.employeeId, t.id),
    index("notifications_unread_idx").on(t.employeeId).where(sql`${t.readAt} is null`),
    index("notifications_event_idx").on(t.eventKey.op("text_pattern_ops")),
  ],
);

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    /** Начало первого вопроса. */
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ai_conversations_employee_idx").on(t.employeeId, t.updatedAt)],
);

export type AnswerSource = { page: "home" | "analytics" | "orders" | "order" | "deliveries" | "returns" | "clients" | "client" | "debts" | "inventory" | "product"; href: string; from?: string; to?: string };

/** Вопрос и ответ на него. Пока ответа нет, `answer` пуст, после сбоя заполнен `problem`. */
export const aiMessages = pgTable(
  "ai_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").notNull().references(() => aiConversations.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    answer: text("answer"),
    sources: jsonb("sources").$type<AnswerSource[]>().notNull().default([]),
    problem: text("problem"),
    /** Повтор после сбоя тоже считается в дневной предел. */
    attempts: integer("attempts").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("ai_messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

/** Общий календарь компании. Подключён может быть только один. Ключи доступа зашифрованы. */
export const calendarConnections = pgTable("calendar_connections", {
  id: integer("id").primaryKey().default(1),
  title: text("title"),
  refreshToken: text("refresh_token").notNull(),
  accessToken: text("access_token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** Google отозвал доступ: администратору нужно подключить календарь заново. */
  isRevoked: boolean("is_revoked").notNull().default(false),
  connectedBy: uuid("connected_by").notNull().references(() => employees.id),
  createdAt: createdAt(),
}, (t) => [check("calendar_connections_single", sql`${t.id} = 1`)]);

/** Событие календаря, которое добавили из CRM. На доставку и на клиента приходится по одному. */
export const calendarLinks = pgTable(
  "calendar_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id").unique().references(() => deliveries.id),
    clientId: uuid("client_id").unique().references(() => clients.id),
    /** Пусто, пока Google не подтвердил создание. */
    eventId: text("event_id"),
    day: date("day").notNull(),
    fromTime: text("from_time").notNull(),
    toTime: text("to_time").notNull(),
    isSaved: boolean("is_saved").notNull().default(false),
    actorId: uuid("actor_id").notNull().references(() => employees.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("calendar_links_one_subject", sql`num_nonnulls(${t.deliveryId}, ${t.clientId}) = 1`)],
);

/** Когда последний раз выполнялась регулярная проверка. */
export const jobRuns = pgTable("job_runs", {
  name: text("name").primaryKey(),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull(),
});

export type Return = typeof returns.$inferSelect;
export type Employee = typeof employees.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Order = typeof orders.$inferSelect;
