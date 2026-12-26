import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Actor } from "./auth/actor";
import type { Db } from "./db/client";
import { idempotencyKeys } from "./db/schema";
import { AppError } from "./errors";

/** Внешний сервис не выполнил свою часть: ту же форму можно отправить ещё раз. */
export const releaseKey = (db: Db, actor: Actor, key: string) =>
  db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.employeeId, actor.id), eq(idempotencyKeys.key, key)));

/**
 * Выполняет действие в транзакции ровно один раз. Повтор с тем же ключом
 * (двойной клик, обрыв связи) получает первый ответ и ничего не меняет.
 */
export async function once<T extends object>(
  db: Db,
  actor: Actor,
  key: string,
  request: unknown,
  action: (tx: Db) => Promise<T>,
): Promise<T> {
  const requestHash = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  return db.transaction(async (tx) => {
    // Одновременный повтор ждёт здесь, пока первый запрос не завершится.
    const [first] = await tx
      .insert(idempotencyKeys)
      .values({ employeeId: actor.id, key, requestHash })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    const own = and(eq(idempotencyKeys.employeeId, actor.id), eq(idempotencyKeys.key, key));
    if (!first) {
      const [saved] = await tx.select().from(idempotencyKeys).where(own);
      if (saved?.requestHash !== requestHash) throw new AppError(409, "repeat_key_reused");
      return saved.response as T;
    }
    const response = await action(tx);
    await tx.update(idempotencyKeys).set({ response }).where(own);
    return response;
  });
}
