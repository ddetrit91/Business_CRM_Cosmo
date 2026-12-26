import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { assertOffice, type Actor } from "../auth/actor";
import { startOfDay, today } from "../dates";
import type { Db } from "../db/client";
import { aiConversations, aiMessages, employees } from "../db/schema";
import { AppError, fieldError, notFound } from "../errors";
import { getSettings } from "../settings/service";
import { id, isId, text } from "../validation";
import { answerQuestion } from "./agents";
import { isAssistantEnabled } from "./gemini";

export const questionInput = z.union([
  z.object({ question: text(2, 1000), conversationId: id.nullable().default(null) }),
  /** Повтор вопроса, на который ответить не удалось. */
  z.object({ messageId: id }),
]);

const HISTORY = 6;
const KEEP_DAYS = 90;
/** Дольше ответ не готовится: значит, сервер остановили посреди вопроса. */
const LOST_AFTER = 75_000;

type Message = typeof aiMessages.$inferSelect;
const toView = ({ id: messageId, conversationId, question, answer, sources, problem, startedAt, createdAt }: Message) => ({
  id: messageId,
  conversationId,
  question,
  answer,
  sources,
  problem: problem ?? (!answer && startedAt.getTime() < Date.now() - LOST_AFTER ? "unavailable" : null),
  createdAt,
});
export type AssistantMessage = ReturnType<typeof toView>;

/** Задать вопрос. Сама модель отвечает вне транзакции: пока она думает, база свободна. */
export async function askAssistant(db: Db, actor: Actor, input: z.infer<typeof questionInput>) {
  assertOffice(actor);
  if (!isAssistantEnabled()) throw new AppError(409, "ai_disabled");
  const message = await db.transaction((tx) => startQuestion(tx, actor, input));
  const history = await db
    .select({ question: aiMessages.question, answer: sql<string>`${aiMessages.answer}` })
    .from(aiMessages)
    .where(and(eq(aiMessages.conversationId, message.conversationId), isNotNull(aiMessages.answer), lt(aiMessages.createdAt, message.createdAt)))
    .orderBy(desc(aiMessages.createdAt))
    .limit(HISTORY);
  const result = await answerQuestion(db, actor, history.reverse(), message.question);
  const [saved] = await db
    .update(aiMessages)
    .set("problem" in result ? { problem: result.problem } : { answer: result.answer, sources: result.sources, problem: null })
    .where(and(eq(aiMessages.id, message.id), isNull(aiMessages.answer)))
    .returning();
  return toView(saved ?? message);
}

async function startQuestion(tx: Db, actor: Actor, input: z.infer<typeof questionInput>) {
  // Одновременные вопросы одного сотрудника проходят здесь по очереди: иначе предел можно обойти.
  await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, actor.id)).for("no key update");
  const own = tx.select({ id: aiConversations.id }).from(aiConversations).where(eq(aiConversations.employeeId, actor.id));
  const { aiQuestionsPerDay } = await getSettings(tx);
  const [used] = await tx
    .select({
      today: sql<number>`coalesce(sum(${aiMessages.attempts}) filter (where ${gte(aiMessages.startedAt, startOfDay(today()))}), 0)`.mapWith(Number),
      waiting: sql<number>`count(*) filter (where ${aiMessages.answer} is null and ${aiMessages.problem} is null and ${gte(aiMessages.startedAt, new Date(Date.now() - LOST_AFTER))})`.mapWith(Number),
    })
    .from(aiMessages)
    .where(inArray(aiMessages.conversationId, own));
  if ((used?.waiting ?? 0) > 0) throw new AppError(409, "ai_busy");
  if ((used?.today ?? 0) >= aiQuestionsPerDay) throw new AppError(429, "ai_limit", { values: { count: aiQuestionsPerDay } });

  const now = new Date();
  if ("messageId" in input) {
    const [again] = await tx
      .update(aiMessages)
      .set({ problem: null, startedAt: now, attempts: sql`case when ${aiMessages.startedAt} >= ${startOfDay(today())} then ${aiMessages.attempts} else 0 end + 1` })
      .where(and(eq(aiMessages.id, input.messageId), isNull(aiMessages.answer), inArray(aiMessages.conversationId, own)))
      .returning();
    if (!again) throw notFound();
    return again;
  }
  const { question } = input;
  if (!question) throw fieldError("question", "required");
  let { conversationId } = input;
  if (conversationId) {
    const [found] = await tx.update(aiConversations).set({ updatedAt: now }).where(and(eq(aiConversations.id, conversationId), eq(aiConversations.employeeId, actor.id))).returning({ id: aiConversations.id });
    if (!found) throw notFound();
  } else {
    const [created] = await tx.insert(aiConversations).values({ employeeId: actor.id, title: question.slice(0, 80) }).returning({ id: aiConversations.id });
    conversationId = created!.id;
  }
  const [message] = await tx.insert(aiMessages).values({ conversationId, question, startedAt: now, createdAt: now }).returning();
  return message!;
}

/** Переписку видит только её автор, администратор тоже видит лишь свою. */
export async function listConversations(db: Db, actor: Actor) {
  assertOffice(actor);
  return db.select({ id: aiConversations.id, title: aiConversations.title, updatedAt: aiConversations.updatedAt }).from(aiConversations).where(eq(aiConversations.employeeId, actor.id)).orderBy(desc(aiConversations.updatedAt)).limit(50);
}
export type Conversation = Awaited<ReturnType<typeof listConversations>>[number];

export async function getConversation(db: Db, actor: Actor, conversationId: string) {
  assertOffice(actor);
  const [found] = isId(conversationId) ? await db.select({ id: aiConversations.id }).from(aiConversations).where(and(eq(aiConversations.id, conversationId), eq(aiConversations.employeeId, actor.id))) : [];
  if (!found) throw notFound();
  const messages = await db.select().from(aiMessages).where(eq(aiMessages.conversationId, found.id)).orderBy(asc(aiMessages.createdAt));
  return { id: found.id, messages: messages.map(toView) };
}

export const clearOldConversations = (tx: Db) => tx.delete(aiConversations).where(lt(aiConversations.updatedAt, new Date(Date.now() - KEEP_DAYS * 86_400_000)));
