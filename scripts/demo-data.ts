// Вымышленные товары и клиенты. Телефоны начинаются с +998 00 — такого кода оператора нет.
import { eq } from "drizzle-orm";
import type { Actor } from "../src/server/auth/actor";
import { createCategory, createProduct } from "../src/server/catalog/service";
import { adjustBonus } from "../src/server/bonuses/service";
import { createClient } from "../src/server/clients/service";
import { addDays, today } from "../src/server/dates";
import type { Db } from "../src/server/db/client";
import { clients, deliveries, orders, products, stockLots, type Order } from "../src/server/db/schema";
import { addPayment } from "../src/server/finance/service";
import { assignDelivery, completeDelivery } from "../src/server/deliveries/service";
import { confirmOrder, createOrder, packOrder, shipOrder } from "../src/server/orders/service";
import { createReceipt } from "../src/server/stock/service";

const CATEGORIES = {
  peel: { nameRu: "Пилинги", nameUz: "Пилинглар" },
  serum: { nameRu: "Сыворотки", nameUz: "Зардоблар" },
  mask: { nameRu: "Маски", nameUz: "Ниқоблар" },
  care: { nameRu: "Кремы и уход", nameUz: "Кремлар ва парвариш" },
  tools: { nameRu: "Расходные материалы", nameUz: "Сарф материаллари" },
};

type Lot = { quantity: number; unitCost: number; days?: number; lotNumber?: string };
type DemoProduct = {
  sku: string;
  category: keyof typeof CATEGORIES;
  nameRu: string;
  nameUz: string;
  description?: string;
  salePrice: number;
  minStock: number;
  lots: Lot[];
};

const PRODUCTS: DemoProduct[] = [
  { sku: "PL-030", category: "peel", nameRu: "Пилинг миндальный 30%, 50 мл", nameUz: "Бодом пилинги 30%, 50 мл", description: "Мягкий кислотный пилинг для салонных процедур.", salePrice: 320_000, minStock: 6, lots: [{ quantity: 8, unitCost: 190_000, days: 41, lotNumber: "A-118" }, { quantity: 20, unitCost: 198_000, days: 390, lotNumber: "A-204" }] },
  { sku: "PL-070", category: "peel", nameRu: "Пилинг гликолевый 70%, 30 мл", nameUz: "Гликоль пилинги 70%, 30 мл", salePrice: 410_000, minStock: 5, lots: [{ quantity: 4, unitCost: 260_000, days: 210, lotNumber: "G-031" }] },
  { sku: "SR-101", category: "serum", nameRu: "Сыворотка с витамином C, 30 мл", nameUz: "С витаминли зардоб, 30 мл", description: "Антиоксидантная сыворотка. Хранить в тёмном месте.", salePrice: 280_000, minStock: 10, lots: [{ quantity: 3, unitCost: 150_000, days: -9, lotNumber: "C-077" }, { quantity: 24, unitCost: 155_000, days: 180, lotNumber: "C-090" }] },
  { sku: "SR-140", category: "serum", nameRu: "Сыворотка гиалуроновая, 30 мл", nameUz: "Гиалурон зардоби, 30 мл", salePrice: 240_000, minStock: 10, lots: [{ quantity: 36, unitCost: 130_000, days: 420, lotNumber: "H-412" }] },
  { sku: "SR-220", category: "serum", nameRu: "Сыворотка с ниацинамидом 10%, 30 мл", nameUz: "Ниацинамидли зардоб 10%, 30 мл", salePrice: 210_000, minStock: 8, lots: [] },
  { sku: "MS-010", category: "mask", nameRu: "Маска альгинатная успокаивающая, 200 г", nameUz: "Тинчлантирувчи алгинат ниқоб, 200 г", salePrice: 165_000, minStock: 12, lots: [{ quantity: 40, unitCost: 88_000, days: 300, lotNumber: "M-520" }] },
  { sku: "MS-025", category: "mask", nameRu: "Маска глиняная очищающая, 150 мл", nameUz: "Тозаловчи гил ниқоб, 150 мл", salePrice: 145_000, minStock: 10, lots: [{ quantity: 14, unitCost: 76_000, days: 23, lotNumber: "M-388" }] },
  { sku: "CR-050", category: "care", nameRu: "Крем с церамидами, 50 мл", nameUz: "Керамидли крем, 50 мл", salePrice: 260_000, minStock: 8, lots: [{ quantity: 18, unitCost: 142_000, days: 510, lotNumber: "K-061" }] },
  { sku: "CR-SPF", category: "care", nameRu: "Крем солнцезащитный SPF 50, 50 мл", nameUz: "Қуёшдан ҳимояловчи крем SPF 50, 50 мл", salePrice: 230_000, minStock: 15, lots: [{ quantity: 30, unitCost: 118_000, days: 260, lotNumber: "S-505" }] },
  { sku: "TL-100", category: "tools", nameRu: "Спонжи косметологические, 100 шт.", nameUz: "Косметология спонжлари, 100 дона", salePrice: 55_000, minStock: 20, lots: [{ quantity: 60, unitCost: 27_000 }] },
];

const people = (kamola: string) => [
  { ownerId: kamola, fullName: "Дилноза Каримова", phone: "+998000000101", specialization: "Пилинги и уход за лицом", salon: "Кабинет «Садаф»", language: "ru" as const, messenger: "@dilnoza_example", notes: "Удобнее звонить после 14:00.", contact: 0, addresses: [{ label: "Кабинет", address: "Ташкент, улица Примерная, 12, кабинет 4", landmark: "Рядом с аптекой, второй этаж", point: { latitude: 41.3123, longitude: 69.2787 }, isMain: true }] },
  { ownerId: kamola, fullName: "Мадина Рустамова", phone: "+998000000102", specialization: "Аппаратная косметология", salon: "Студия «Нафис»", language: "uz-Cyrl" as const, contact: 5, addresses: [{ label: "Студия", address: "Тошкент, Намуна кўчаси, 8", landmark: null, point: { latitude: 41.2995, longitude: 69.2401 }, isMain: true }] },
  { ownerId: kamola, fullName: "Севара Юлдашева", phone: "+998000000103", specialization: "Чистка лица", salon: null, language: "uz-Cyrl" as const, contact: null, addresses: [] },
  { ownerId: undefined, fullName: "Элина Назарова", phone: "+998000000104", specialization: "Антивозрастной уход", salon: "Центр «Оҳанг»", language: "ru" as const, creditLimit: 300_000, contact: -3, addresses: [{ label: "Центр", address: "Самарканд, улица Образцовая, 3", landmark: null, point: null, isMain: true }] },
  { ownerId: undefined, fullName: "Гулнора Ташматова", phone: "+998000000105", specialization: null, salon: "Кабинет «Ойдин»", language: "uz-Cyrl" as const, contact: null, addresses: [] },
];

/** Наполняет только пустой каталог, поэтому введённое вручную не трогает. */
export async function seedDemo(db: Db, admin: Actor, managerId: string, courierId: string) {
  const [[anyProduct], [anyClient], [anyOrder]] = await Promise.all([db.select().from(products).limit(1), db.select().from(clients).limit(1), db.select().from(orders).limit(1)]);
  if (!anyProduct) await seedCatalog(db, admin);
  if (!anyClient) {
    for (const { contact, ...person } of people(managerId)) {
      await createClient(db, admin, { ...person, nextContactOn: contact === null ? null : addDays(today(), contact) });
    }
  }
  const hasOrders = !anyOrder && (await seedOrders(db, admin, courierId));
  return { products: !anyProduct, clients: !anyClient, orders: hasOrders };
}

async function seedCatalog(db: Db, admin: Actor) {
  const ids = new Map<string, string>();
  for (const [key, names] of Object.entries(CATEGORIES)) ids.set(key, (await createCategory(db, admin, names)).id);

  const items = [];
  for (const { lots, category, description = null, ...product } of PRODUCTS) {
    const tracksExpiry = category !== "tools";
    const { id } = await createProduct(db, admin, { ...product, description, tracksExpiry, categoryId: ids.get(category)! });
    for (const { days, lotNumber = null, ...lot } of lots) {
      items.push({ ...lot, productId: id, lotNumber, expiresOn: days === undefined ? null : addDays(today(), Math.max(days, 0)) });
    }
  }
  await createReceipt(db, admin, "demo-receipt", { receivedOn: today(), comment: "Начальный остаток", items });

  // Принять просроченное нельзя, поэтому для примера срок одной партии сдвигается уже после приёмки.
  for (const lot of PRODUCTS.flatMap((product) => product.lots)) {
    if (lot.days !== undefined && lot.days < 0 && lot.lotNumber) {
      await db.update(stockLots).set({ expiresOn: addDays(today(), lot.days) }).where(eq(stockLots.lotNumber, lot.lotNumber));
    }
  }
}

type DemoOrder = {
  phone: string;
  items: Record<string, number>;
  plan: Order["paymentPlan"];
  bonusSpent?: number;
  deliveryFee?: number;
  /** До какого этапа довести заказ и сколько за него уже заплатили. */
  until: "draft" | "confirmed" | "packing" | "shipping" | "delivered";
  paid?: number;
  received?: number;
  /** Через сколько дней назначена доставка. */
  assignedIn?: number;
};

const ORDERS: DemoOrder[] = [
  { phone: "+998000000101", items: { "PL-030": 2, "MS-010": 3 }, plan: "prepaid", until: "delivered", paid: 1_135_000 },
  { phone: "+998000000102", items: { "SR-140": 4 }, plan: "cash_on_delivery", deliveryFee: 30_000, until: "delivered", received: 990_000 },
  { phone: "+998000000104", items: { "CR-050": 1 }, plan: "credit", until: "delivered" },
  { phone: "+998000000103", items: { "CR-SPF": 2, "TL-100": 1 }, plan: "cash_on_delivery", until: "shipping" },
  { phone: "+998000000101", items: { "SR-101": 3 }, plan: "prepaid", bonusSpent: 50_000, until: "packing", paid: 400_000, assignedIn: 0 },
  { phone: "+998000000105", items: { "MS-025": 2 }, plan: "prepaid", until: "confirmed", assignedIn: 1 },
  { phone: "+998000000102", items: { "PL-070": 1, "SR-140": 2 }, plan: "prepaid", until: "draft" },
];

/** Проводит заказы теми же действиями, что и сотрудник, поэтому склад, деньги и баллы сходятся. */
async function seedOrders(db: Db, admin: Actor, courierId: string) {
  const people = new Map((await db.select().from(clients)).map((row) => [row.phone, row.id]));
  const goods = new Map((await db.select().from(products)).map((row) => [row.sku, row.id]));
  const isDemo = ORDERS.every((order) => people.has(order.phone) && Object.keys(order.items).every((sku) => goods.has(sku)));
  if (!isDemo) return false;
  await adjustBonus(db, admin, people.get("+998000000101")!, "demo-bonus", { delta: 60_000, comment: "Баллы из прежнего учёта" });

  for (const [index, demo] of ORDERS.entries()) {
    const key = (step: string) => `demo-order-${index}-${step}`;
    const { id } = await createOrder(db, admin, key("create"), {
      clientId: people.get(demo.phone)!,
      items: Object.entries(demo.items).map(([sku, quantity]) => ({ productId: goods.get(sku)!, quantity })),
      paymentPlan: demo.plan,
      bonusSpent: demo.bonusSpent ?? 0,
      deliveryFee: demo.deliveryFee ?? 0,
      discountAmount: 0,
      address: "Ташкент, улица Примерная, 12",
      landmark: null,
      point: { latitude: 41.3123, longitude: 69.2787 },
      comment: null,
    });
    const current = async () => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;
    if (demo.until === "draft") continue;
    const draft = await current();
    await confirmOrder(db, admin, id, key("confirm"), { version: draft.version, total: draft.total });
    if (demo.paid) await addPayment(db, admin, id, key("pay"), { amount: demo.paid, method: "bank_transfer", comment: null });
    if (demo.assignedIn !== undefined) {
      const plan = { courierId, plannedOn: addDays(today(), demo.assignedIn), plannedFrom: "11:00", plannedTo: "14:00", note: "Позвонить за полчаса" };
      await assignDelivery(db, admin, key("assign"), { orderId: id, ...plan });
    }
    if (demo.until === "confirmed") continue;
    await packOrder(db, admin, id, key("pack"), { version: (await current()).version });
    if (demo.until === "packing") continue;
    await shipOrder(db, admin, id, key("ship"), { version: (await current()).version, courierId, note: null });
    if (demo.until === "shipping") continue;
    const [delivery] = await db.select().from(deliveries).where(eq(deliveries.orderId, id));
    await completeDelivery(db, admin, delivery!.id, key("complete"), { recipientType: "client", recipientName: null, received: demo.received ?? 0, method: "cash", comment: null });
  }
  return true;
}
