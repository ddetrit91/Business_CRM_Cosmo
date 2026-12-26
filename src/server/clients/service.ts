import { and, asc, count, desc, eq, inArray, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { LOCALES } from "@/i18n/config";
import { changes, writeAudit, type AuditAction } from "../audit/service";
import { optionalRange, withinOptional } from "../analytics/period";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { today } from "../dates";
import type { Db } from "../db/client";
import { alphabetical, contains, PAGE_SIZE, pageCount } from "../db/query";
import { clientAddresses, clientAssignments, clients, employees, orderEvents, orders, type Client } from "../db/schema";
import { AppError, fieldError, forbidden, isUniqueViolation, notFound } from "../errors";
import { orderBalances } from "../finance/ledger";
import { notify } from "../notifications/service";
import { hasOpenReturn } from "../returns/service";
import { id, isId, money, optionalDay, optionalPhone, optionalText, page, phone, point, search, text, toColumns, toPoint } from "../validation";
import { visibleTo } from "./access";
import { inactiveClients, lastPurchases } from "./stats";

const address = z.object({
  label: text(1, 60),
  address: text(3, 300),
  landmark: optionalText(200).default(null),
  point,
  isMain: z.boolean().default(false),
});
const fields = {
  fullName: text(2, 100, "name_short"),
  phone,
  specialization: optionalText(100),
  salon: optionalText(120),
  language: z.enum(LOCALES, "invalid_value"),
  extraPhone: optionalPhone,
  messenger: optionalText(100),
  notes: optionalText(2000),
  nextContactOn: optionalDay,
  creditLimit: money,
  addresses: z.array(address).max(20, "too_big"),
};
export const createClientInput = z.object({ ...fields, ownerId: id }).partial().required({ fullName: true, phone: true });
export const updateClientInput = z.object({ ...fields, status: z.enum(["active", "archived"], "invalid_value") }).partial();
export const transferInput = z.object({ ownerId: id });

export const clientFilter = z.object({
  q: search.default(""),
  owner: id.optional().catch(undefined),
  state: z.enum(["active", "contact", "inactive", "archived", "all"]).catch("active"),
  /** День, когда карточку добавили. */
  ...optionalRange,
  page,
});

const contactDue = () => and(eq(clients.status, "active"), lte(clients.nextContactOn, today()));

export async function listClients(db: Db, actor: Actor, filter: z.infer<typeof clientFilter>) {
  assertOffice(actor);
  // «ORD-0001» — это номер заказа, а не часть телефона.
  const digits = /\p{L}/u.test(filter.q) ? "" : filter.q.replace(/\D/g, "");
  const purchases = lastPurchases(db);
  const byState = filter.state === "contact" ? contactDue() : filter.state === "inactive" ? await inactiveClients(db, purchases) : filter.state === "all" ? undefined : eq(clients.status, filter.state);
  const where = and(
    visibleTo(actor),
    filter.owner ? eq(clients.ownerId, filter.owner) : undefined,
    byState,
    withinOptional(clients.createdAt, filter),
    filter.q
      ? or(contains([clients.fullName, clients.salon, clients.specialization], filter.q), digits.length >= 3 ? contains([clients.phone, clients.extraPhone], digits) : undefined)
      : undefined,
  );
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: clients.id,
        fullName: clients.fullName,
        specialization: clients.specialization,
        salon: clients.salon,
        phone: clients.phone,
        nextContactOn: clients.nextContactOn,
        ownerName: employees.fullName,
        status: clients.status,
        lastPurchaseAt: purchases.at,
      })
      .from(clients)
      .innerJoin(employees, eq(employees.id, clients.ownerId))
      .leftJoin(purchases, eq(purchases.clientId, clients.id))
      .where(where)
      .orderBy(...(filter.state === "contact" ? [asc(clients.nextContactOn)] : []), ...(filter.state === "inactive" ? [sql`${purchases.at} asc nulls last`] : []), alphabetical(clients.fullName), asc(clients.id))
      .limit(PAGE_SIZE)
      .offset((filter.page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(clients).leftJoin(purchases, eq(purchases.clientId, clients.id)).where(where),
  ]);
  const value = total?.value ?? 0;
  return { items, total: value, page: filter.page, pages: pageCount(value) };
}

export async function getClient(db: Db, actor: Actor, clientId: string) {
  assertOffice(actor);
  const from = alias(employees, "from_employee");
  const to = alias(employees, "to_employee");
  const by = alias(employees, "by_employee");
  const [found] = isId(clientId)
    ? await db
        .select({ client: clients, ownerName: employees.fullName })
        .from(clients)
        .innerJoin(employees, eq(employees.id, clients.ownerId))
        .where(and(eq(clients.id, clientId), visibleTo(actor)))
    : [];
  if (!found) throw notFound();
  const [addresses, assignments] = await Promise.all([
    db
      .select({
        id: clientAddresses.id,
        label: clientAddresses.label,
        address: clientAddresses.address,
        landmark: clientAddresses.landmark,
        latitude: clientAddresses.latitude,
        longitude: clientAddresses.longitude,
        isMain: clientAddresses.isMain,
      })
      .from(clientAddresses)
      .where(eq(clientAddresses.clientId, found.client.id))
      .orderBy(desc(clientAddresses.isMain), alphabetical(clientAddresses.label)),
    db
      .select({
        id: clientAssignments.id,
        fromName: from.fullName,
        toName: to.fullName,
        actorName: by.fullName,
        createdAt: clientAssignments.createdAt,
      })
      .from(clientAssignments)
      .leftJoin(from, eq(from.id, clientAssignments.fromId))
      .innerJoin(to, eq(to.id, clientAssignments.toId))
      .innerJoin(by, eq(by.id, clientAssignments.actorId))
      .where(eq(clientAssignments.clientId, found.client.id))
      .orderBy(desc(clientAssignments.createdAt)),
  ]);
  return { ...found.client, ownerName: found.ownerName, addresses: addresses.map(withPoint), assignments };
}

/** Две колонки базы — одна точка для экрана. */
export const withPoint = <T extends { latitude: number | null; longitude: number | null }>({ latitude, longitude, ...row }: T) => ({
  ...row,
  point: toPoint({ latitude, longitude }),
});
export type ClientCard = Awaited<ReturnType<typeof getClient>>;

/** Кому можно поручить клиента. */
const canOwn = and(eq(employees.status, "active"), or(eq(employees.role, "admin"), eq(employees.jobType, "manager")));

export function listOwners(db: Db, actor: Actor) {
  assertAdmin(actor);
  return db.select({ id: employees.id, fullName: employees.fullName }).from(employees).where(canOwn).orderBy(alphabetical(employees.fullName));
}

/** Блокировка строки не даёт заблокировать сотрудника, пока ему передают клиента. */
async function findOwner(tx: Db, ownerId: string, field = "ownerId") {
  const [owner] = await tx
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .where(and(eq(employees.id, ownerId), canOwn))
    .for("share");
  if (!owner) throw fieldError(field, "owner_unavailable");
  return owner;
}

/** Менеджеру не говорим, чей это клиент: только что телефон занят. */
async function assertPhoneFree(tx: Db, actor: Actor, value: string, exceptId?: string) {
  const [taken] = await tx
    .select({ ownerId: clients.ownerId })
    .from(clients)
    .where(and(eq(clients.phone, value), exceptId ? ne(clients.id, exceptId) : undefined));
  if (!taken) return;
  const visible = actor.role === "admin" || taken.ownerId === actor.id;
  throw fieldError("phone", visible ? "client_phone_taken" : "client_phone_taken_other", 409);
}

async function saveAddresses(tx: Db, clientId: string, list: z.infer<typeof address>[]) {
  await tx.delete(clientAddresses).where(eq(clientAddresses.clientId, clientId));
  if (list.length === 0) return;
  const main = Math.max(0, list.findIndex((item) => item.isMain));
  await tx.insert(clientAddresses).values(list.map(({ point, ...item }, index) => ({ ...item, ...toColumns(point), clientId, isMain: index === main })));
}

const audit = (tx: Db, actor: Actor, action: AuditAction, client: Client, details: { before?: Record<string, unknown>; after?: Record<string, unknown> }) =>
  writeAudit(tx, { actorId: actor.id, action, entityType: "client", entityId: client.id, entityName: client.fullName, ...details, ip: actor.ip });

export async function createClient(db: Db, actor: Actor, input: z.infer<typeof createClientInput>) {
  assertOffice(actor);
  const { addresses = [], ownerId = actor.id, ...data } = input;
  if (actor.role !== "admin" && (ownerId !== actor.id || data.creditLimit)) throw forbidden();

  return db.transaction(async (tx) => {
    const owner = await findOwner(tx, ownerId);
    await assertPhoneFree(tx, actor, data.phone);
    const [client] = await tx.insert(clients).values({ ...data, ownerId: owner.id }).returning().catch(phoneTaken);
    await saveAddresses(tx, client!.id, addresses);
    await tx.insert(clientAssignments).values({ clientId: client!.id, toId: owner.id, actorId: actor.id });
    await audit(tx, actor, "client_created", client!, { after: { owner: owner.fullName, ...(client!.creditLimit && { creditLimit: client!.creditLimit }) } });
    return { id: client!.id, fullName: client!.fullName };
  });
}

/** Срабатывает, только если двое сохранили один телефон в одно мгновение. */
const phoneTaken = (error: unknown): never => {
  throw isUniqueViolation(error) ? fieldError("phone", "client_phone_taken_other", 409) : error;
};

export async function updateClient(db: Db, actor: Actor, clientId: string, input: z.infer<typeof updateClientInput>) {
  assertOffice(actor);
  if (!isId(clientId)) throw notFound();
  const { addresses, ...data } = input;

  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(clients).where(and(eq(clients.id, clientId), visibleTo(actor))).for("update");
    if (!before) throw notFound();
    if (actor.role !== "admin" && data.creditLimit !== undefined && data.creditLimit !== before.creditLimit) throw forbidden();
    if (data.status === "archived" && before.status === "active") await assertSettled(tx, before.id);
    if (data.phone && data.phone !== before.phone) await assertPhoneFree(tx, actor, data.phone, before.id);

    const [client] = await tx.update(clients).set({ ...data, updatedAt: new Date() }).where(eq(clients.id, before.id)).returning().catch(phoneTaken);
    if (addresses) await saveAddresses(tx, before.id, addresses);

    const pick = (row: Client) => ({ creditLimit: row.creditLimit, recordStatus: row.status });
    const changed = changes(pick(before), pick(client!));
    if (Object.keys(changed.after).length > 0) await audit(tx, actor, "client_updated", client!, changed);
    return { id: client!.id, fullName: client!.fullName };
  });
}

/** Заказы, которые ещё в работе. Они переходят вместе с клиентом. */
const activeOrders = (clientId: string) => and(eq(orders.clientId, clientId), inArray(orders.status, ["draft", "confirmed", "packing", "shipping"]));

async function assertSettled(tx: Db, clientId: string) {
  const balances = orderBalances(tx);
  // Мешает и долг клиента, и деньги, которые ему ещё не вернули.
  const [open] = await tx
    .select({ id: orders.id })
    .from(orders)
    .leftJoin(balances, eq(balances.orderId, orders.id))
    .where(and(eq(orders.clientId, clientId), or(activeOrders(clientId), sql`${balances.charged} <> ${balances.received}`)))
    .limit(1);
  if (open || (await hasOpenReturn(tx, clientId))) throw new AppError(409, "client_has_orders");
}

export async function transferClient(db: Db, actor: Actor, clientId: string, input: z.infer<typeof transferInput>) {
  assertAdmin(actor);
  if (!isId(clientId)) throw notFound();
  return db.transaction(async (tx) => {
    const owner = await findOwner(tx, input.ownerId);
    // Сотрудник блокируется раньше клиента, как и при его увольнении: иначе эти действия ждали бы друг друга.
    const [current] = await tx.select({ ownerId: clients.ownerId }).from(clients).where(eq(clients.id, clientId));
    if (!current) throw notFound();
    await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, current.ownerId)).for("share");
    const [client] = await tx.select().from(clients).where(eq(clients.id, clientId)).for("update");
    if (client?.ownerId !== current.ownerId) throw new AppError(409, "client_changed");
    if (client.ownerId === owner.id) throw fieldError("ownerId", "owner_same");
    await reassign(tx, actor, client, owner);
    await notify(tx, { type: "client_transferred", employees: [owner.id], except: actor.id, href: `/clients/${client.id}`, params: { client: client.fullName } });
    return { ownerName: owner.fullName };
  });
}

/** Передаёт всех клиентов сотрудника, включая архивных: иначе их никто не увидит. */
export async function transferAllClients(tx: Db, actor: Actor, fromId: string, toId: string | undefined, field: string) {
  const own = await tx.select().from(clients).where(eq(clients.ownerId, fromId)).orderBy(asc(clients.id)).for("update");
  if (own.length === 0) return;
  if (!toId) throw fieldError(field, "employee_has_clients", 409);
  if (toId === fromId) throw fieldError(field, "owner_same");
  const owner = await findOwner(tx, toId, field);
  for (const client of own) await reassign(tx, actor, client, owner);
  // Одно сообщение на всех: сотня одинаковых скрыла бы остальные.
  await notify(tx, { type: "clients_transferred", employees: [owner.id], except: actor.id, href: "/clients", params: { count: own.length } });
}

async function reassign(tx: Db, actor: Actor, client: Client, owner: { id: string; fullName: string }) {
  const [previous] = await tx.select({ fullName: employees.fullName }).from(employees).where(eq(employees.id, client.ownerId));
  await tx.update(clients).set({ ownerId: owner.id, updatedAt: new Date() }).where(eq(clients.id, client.id));
  await tx.insert(clientAssignments).values({ clientId: client.id, fromId: client.ownerId, toId: owner.id, actorId: actor.id });
  const moved = await tx
    .update(orders)
    .set({ ownerId: owner.id, updatedAt: new Date() })
    .where(activeOrders(client.id))
    .returning({ id: orders.id, status: orders.status });
  // У черновика ленты ещё нет: его можно удалить.
  const events = moved.filter((order) => order.status !== "draft");
  if (events.length > 0) {
    await tx.insert(orderEvents).values(events.map((order) => ({ orderId: order.id, type: "transferred" as const, data: { owner: owner.fullName }, actorId: actor.id })));
  }
  await audit(tx, actor, "client_transferred", client, { before: { owner: previous?.fullName }, after: { owner: owner.fullName } });
}

/** Для главной страницы: сколько клиентов и скольким пора позвонить. */
export async function clientSummary(db: Db, actor: Actor) {
  assertOffice(actor);
  const [row] = await db
    .select({
      active: sql<number>`count(*) filter (where ${eq(clients.status, "active")})`.mapWith(Number),
      contactDue: sql<number>`count(*) filter (where ${contactDue()})`.mapWith(Number),
    })
    .from(clients)
    .where(visibleTo(actor));
  return row ?? { active: 0, contactDue: 0 };
}

export async function clientCounts(db: Db, actor: Actor) {
  assertAdmin(actor);
  const rows = await db.select({ ownerId: clients.ownerId, value: count() }).from(clients).groupBy(clients.ownerId);
  return new Map(rows.map((row) => [row.ownerId, row.value]));
}
