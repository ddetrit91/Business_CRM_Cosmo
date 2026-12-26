import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { MESSAGES, toLocale } from "@/i18n/config";
import { appUrl } from "../app-url";
import { writeAudit } from "../audit/service";
import { assertAdmin, assertOffice, type Actor } from "../auth/actor";
import { findVisibleClient } from "../clients/access";
import { addDays, today } from "../dates";
import type { Db } from "../db/client";
import { calendarConnections, calendarLinks, clients, deliveries, orders } from "../db/schema";
import { AppError, fieldError, forbidden, notFound } from "../errors";
import { orderNumber } from "../orders/calc";
import { decrypt, encrypt, hasEncryptionKey } from "../secrets";
import { day, id, isId } from "../validation";
import { AccessRevoked, allowsEvents, ApprovalNeeded, CallRejected, createEvent, exchangeCode, listEvents, moveEvent, refreshAccess, revokeAccess, serviceAccess, signInUrl, type EventTime, type Question } from "./google";
import { readServiceAccount, type ServiceAccount } from "./service-account";

const clock = z.string("required").regex(/^([01]\d|2[0-3]):[0-5]\d$/, "invalid_value");
export const eventInput = z
  .object({
    kind: z.enum(["delivery", "client"]),
    id,
    day,
    from: clock,
    to: clock,
    approval: z.object({ state: z.string().min(1).max(20_000), choice: z.string().regex(/^ALLOW_[A-Z_]{1,40}$/, "invalid_value") }).optional(),
  })
  .refine((value) => value.from < value.to, { path: ["to"], message: "time_order" });

/** «Разрешать всегда» действует на всю компанию, поэтому такой выбор есть только у администратора. */
const canChoose = (actor: Actor, choice: string) => choice === "ALLOW_ONCE" || actor.role === "admin";

/** Столько самое большее длится одно добавление: несколько запросов к Google подряд. */
const BUSY_FOR = 120_000;
const SEARCH_DAYS = 400;

export const isCalendarConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()) && hasEncryptionKey();

const readConnection = async (db: Db) => (await db.select().from(calendarConnections))[0] ?? null;

export async function calendarState(db: Db) {
  // Сервис-аккаунт работает сразу: входить и отключаться в настройках нечему.
  if (readServiceAccount()) return { isConfigured: true, isConnected: true, isRevoked: false, title: null, isService: true };
  if (!isCalendarConfigured()) return { isConfigured: false, isConnected: false, isRevoked: false, title: null, isService: false };
  const connection = await readConnection(db);
  return { isConfigured: true, isConnected: Boolean(connection && !connection.isRevoked), isRevoked: connection?.isRevoked ?? false, title: connection?.title ?? null, isService: false };
}
export type CalendarState = Awaited<ReturnType<typeof calendarState>>;

/** Начало входа через Google. `state` возвращается вместе с ответом и доказывает, что вход начали здесь. */
export function startConnection(actor: Actor) {
  assertAdmin(actor);
  if (!isCalendarConfigured()) throw new AppError(409, "calendar_disabled");
  const state = randomBytes(24).toString("base64url");
  return { state, url: signInUrl(state) };
}

export async function finishConnection(db: Db, actor: Actor, code: string) {
  assertAdmin(actor);
  if (!isCalendarConfigured()) throw new AppError(409, "calendar_disabled");
  const access = await exchangeCode(code);
  if (!access.refreshToken || !allowsEvents(access.scope)) throw new AppError(400, "calendar_no_access");
  // Первое обращение сразу показывает, что доступ действительно работает.
  const { title } = await listEvents(access.accessToken, today(), today());
  const row = { title, refreshToken: encrypt(access.refreshToken), accessToken: encrypt(access.accessToken), expiresAt: access.expiresAt, isRevoked: false, connectedBy: actor.id, createdAt: new Date() };
  await db.transaction(async (tx) => {
    await tx.insert(calendarConnections).values({ id: 1, ...row }).onConflictDoUpdate({ target: calendarConnections.id, set: row });
    await writeAudit(tx, { actorId: actor.id, action: "calendar_connected", entityType: "settings", ip: actor.ip });
  });
}

export async function disconnect(db: Db, actor: Actor) {
  assertAdmin(actor);
  const connection = await readConnection(db);
  if (!connection) return { isRevokedAtGoogle: true };
  await db.transaction(async (tx) => {
    await tx.delete(calendarConnections);
    await writeAudit(tx, { actorId: actor.id, action: "calendar_disconnected", entityType: "settings", ip: actor.ip });
  });
  // Ключи из CRM уже удалены. Если Google не ответил, доступ нужно убрать и в самом аккаунте.
  try {
    return { isRevokedAtGoogle: await revokeAccess(decrypt(connection.refreshToken)) };
  } catch {
    return { isRevokedAtGoogle: false };
  }
}

/** Временный ключ сервис-аккаунта живёт около часа, поэтому запрашивается не на каждое действие. */
let serviceToken: { email: string; value: string; expiresAt: Date } | undefined;

async function withServiceAccount<T>(account: ServiceAccount, request: (token: string) => Promise<T>): Promise<T> {
  const renew = async () => {
    const { accessToken, expiresAt } = await serviceAccess(account);
    serviceToken = { email: account.email, value: accessToken, expiresAt };
    return accessToken;
  };
  try {
    if (serviceToken?.email === account.email && serviceToken.expiresAt.getTime() > Date.now() + 60_000) {
      try {
        return await request(serviceToken.value);
      } catch (error) {
        if (!(error instanceof AccessRevoked)) throw error;
      }
    }
    return await request(await renew());
  } catch (error) {
    if (!(error instanceof AccessRevoked)) throw error;
    serviceToken = undefined;
    throw new AppError(409, "calendar_revoked");
  }
}

/** Выполняет запрос с действующим доступом. Если Google его уже не принимает, один раз обновляет и повторяет. */
async function withAccess<T>(db: Db, request: (token: string) => Promise<T>): Promise<T> {
  const account = readServiceAccount();
  if (account) return withServiceAccount(account, request);
  const connection = isCalendarConfigured() ? await readConnection(db) : null;
  if (!connection || connection.isRevoked) throw new AppError(409, "calendar_disabled");
  // Пока шёл запрос, календарь могли подключить заново: новое подключение не трогаем.
  const same = eq(calendarConnections.refreshToken, connection.refreshToken);
  try {
    if (connection.expiresAt.getTime() > Date.now() + 60_000) {
      try {
        return await request(decrypt(connection.accessToken));
      } catch (error) {
        if (!(error instanceof AccessRevoked)) throw error;
      }
    }
    const fresh = await refreshAccess(decrypt(connection.refreshToken));
    await db
      .update(calendarConnections)
      .set({ accessToken: encrypt(fresh.accessToken), expiresAt: fresh.expiresAt })
      .where(same);
    return await request(fresh.accessToken);
  } catch (error) {
    if (!(error instanceof AccessRevoked)) throw error;
    await db.update(calendarConnections).set({ isRevoked: true }).where(same);
    throw new AppError(409, "calendar_revoked");
  }
}

type Subject = { kind: "delivery" | "client"; id: string };

/** Название и ссылка для события. Имени, телефона, адреса и сумм здесь нет: календарь видят не только сотрудники с доступом. */
async function describe(db: Db, actor: Actor, subject: Subject) {
  const words = MESSAGES[toLocale(actor.locale)].calendar;
  if (subject.kind === "client") {
    const client = await findVisibleClient(db, actor, subject.id);
    if (client.status !== "active") throw notFound();
    return { summary: words.clientEvent, path: `/clients/${client.id}` };
  }
  const [row] = isId(subject.id)
    ? await db
        .select({ number: orders.number, orderId: orders.id, status: deliveries.status })
        .from(deliveries)
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(and(eq(deliveries.id, subject.id), actor.role === "admin" ? undefined : eq(orders.ownerId, actor.id)))
    : [];
  if (!row) throw notFound();
  if (row.status !== "assigned" && row.status !== "in_transit") throw new AppError(409, "delivery_status");
  return { summary: words.deliveryEvent.replace("{number}", orderNumber(row.number)), path: `/orders/${row.orderId}` };
}

const linkOf = ({ kind, id: subjectId }: Subject) => (kind === "delivery" ? eq(calendarLinks.deliveryId, subjectId) : eq(calendarLinks.clientId, subjectId));

/**
 * Добавляет событие или переносит уже добавленное. Нажать «Добавить» может только человек с правом на эту запись.
 * Если Google просит подтверждения, возвращает его вопрос. Ответ человека приходит вторым запросом с теми же данными.
 * Google не умеет узнавать повтор, поэтому перед ним CRM ищет в календаре событие со своей меткой.
 */
export async function saveEvent(db: Db, actor: Actor, { kind, id: subjectId, approval, ...when }: z.infer<typeof eventInput>): Promise<{ isMoved: boolean } | { question: Question }> {
  assertOffice(actor);
  if (approval && !canChoose(actor, approval.choice)) throw forbidden();
  if (when.day < today()) throw fieldError("day", "date_past");
  const subject = { kind, id: subjectId };
  const { summary, path } = await describe(db, actor, subject);
  const { link, before } = await db.transaction(async (tx) => {
    // Клиент блокируется первым: два нажатия подряд не создадут два события.
    const owner = kind === "client" ? eq(clients.id, subjectId) : eq(clients.id, tx.select({ id: orders.clientId }).from(orders).innerJoin(deliveries, eq(deliveries.orderId, orders.id)).where(eq(deliveries.id, subjectId)));
    await tx.select({ id: clients.id }).from(clients).where(owner).for("update");
    const [found] = await tx.select().from(calendarLinks).where(linkOf(subject));
    // Пока Google отвечает на первое нажатие, второе ждать нечего.
    if (found && !found.isSaved && found.updatedAt.getTime() > Date.now() - BUSY_FOR) throw new AppError(409, "calendar_busy");
    const values = { day: when.day, fromTime: when.from, toTime: when.to, isSaved: false, actorId: actor.id, updatedAt: new Date() };
    const [saved] = found
      ? await tx.update(calendarLinks).set(values).where(eq(calendarLinks.id, found.id)).returning()
      : await tx.insert(calendarLinks).values({ ...values, ...(kind === "delivery" ? { deliveryId: subjectId } : { clientId: subjectId }) }).returning();
    return { link: saved!, before: found };
  });

  const dialog = { locale: toLocale(actor.locale), approval };
  const mark = `CRM ${link.id.slice(0, 8)}`;
  const setLink = (values: Partial<typeof calendarLinks.$inferInsert>) => db.update(calendarLinks).set(values).where(eq(calendarLinks.id, link.id));
  /** Прошлая попытка могла создать событие в прежний день, а ответ потерялся. Пока не проверено, день не забываем. */
  let isUnchecked = Boolean(before && !link.eventId);

  async function send(token: string) {
    const create = () => createEvent(token, when, summary, `${appUrl(path)}\n${mark}`, dialog);
    let { eventId } = link;
    if (before && !eventId) {
      eventId = (await listEvents(token, before.day, before.day)).events.find((event) => event.description?.includes(mark))?.id ?? null;
      isUnchecked = false;
      if (eventId) await setLink({ eventId });
    }
    if (!eventId) return { event: await create(), isMoved: false };
    try {
      return { event: await moveEvent(token, eventId, when, dialog), isMoved: true };
    } catch (error) {
      // При обрыве связи перенос мог пройти, поэтому новое событие не создаётся.
      if (!(error instanceof CallRejected)) throw error;
      // Google отказал: событие могли удалить в самом календаре. Новое создаётся, только если прежнего нигде нет.
      const { events } = await listEvents(token, addDays(today(), -SEARCH_DAYS), addDays(today(), SEARCH_DAYS), mark);
      if (events.some((event) => event.id === eventId)) throw error;
      return { event: await create(), isMoved: false };
    }
  }

  try {
    const { event, isMoved } = await withAccess(db, send);
    await setLink({ eventId: event.id, isSaved: true, updatedAt: new Date() });
    return { isMoved };
  } catch (error) {
    // Ожидание снимается, чтобы «Повторить» сработало сразу.
    await setLink({ updatedAt: new Date(0), ...(before && isUnchecked && { day: before.day, fromTime: before.fromTime, toTime: before.toTime }) });
    if (!(error instanceof ApprovalNeeded)) throw error;
    const { options, ...question } = error.question;
    return { question: { ...question, options: options.filter(({ value }) => value.startsWith("ALLOW_") && canChoose(actor, value)) } };
  }
}

/** Что показать на кнопке: событие ещё не добавлено, добавлено, не дошло или устарело. */
export async function calendarDraft(db: Db, subject: Subject, planned: { day: string | null; from?: string | null; to?: string | null }) {
  const state = await calendarState(db);
  if (!state.isConfigured) return null;
  const [link] = await db.select().from(calendarLinks).where(linkOf(subject));
  const isDelivery = subject.kind === "delivery";
  // Прошедший день предлагать бессмысленно: ближайший — сегодня для доставки и завтра для звонка клиенту.
  const nearest = isDelivery ? today() : addDays(today(), 1);
  const suggested: EventTime = {
    day: planned.day && planned.day >= today() ? planned.day : nearest,
    from: planned.from ?? (isDelivery ? "09:00" : "10:00"),
    to: planned.to ?? (isDelivery ? "18:00" : "10:30"),
  };
  // Сравнивается только то, что указано в самой доставке: время, которого в ней нет, человек выбрал сам.
  const differs = (value: string | null | undefined, current: string) => Boolean(value) && value !== current;
  const isStale = Boolean(link?.isSaved && isDelivery && (differs(planned.day, link.day) || differs(planned.from, link.fromTime) || differs(planned.to, link.toTime)));
  return { ...subject, isConnected: state.isConnected, suggested, saved: link ? { day: link.day, from: link.fromTime, to: link.toTime, isSaved: link.isSaved, hasEvent: Boolean(link.eventId) } : null, isStale };
}
export type CalendarDraft = NonNullable<Awaited<ReturnType<typeof calendarDraft>>>;
