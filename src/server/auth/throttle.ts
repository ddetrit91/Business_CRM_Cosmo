import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { loginThrottle } from "../db/schema";
import { AppError } from "../errors";

const MINUTE = 60_000;
const FORGET_AFTER = 15 * MINUTE;
const FIRST_DELAY = 30_000;
const MAX_DELAY = 5 * MINUTE;

/**
 * Засчитывает попытку до проверки пароля, чтобы параллельные запросы не обходили лимит.
 * После `limit` попыток подряд каждая следующая пауза вдвое длиннее.
 */
export async function reserveAttempt(db: Db, key: string, limit: number, now = new Date()) {
  const retryAfter = await db.transaction(async (tx) => {
    await tx.insert(loginThrottle).values({ key, lastAttemptAt: now }).onConflictDoNothing();
    const [row] = await tx.select().from(loginThrottle).where(eq(loginThrottle.key, key)).for("update");
    if (!row) return 0;
    if (row.blockedUntil && row.blockedUntil > now) {
      return Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000);
    }

    const forgotten = now.getTime() - row.lastAttemptAt.getTime() > FORGET_AFTER;
    const failures = forgotten ? 1 : row.failures + 1;
    const delay = failures < limit ? 0 : Math.min(FIRST_DELAY * 2 ** (failures - limit), MAX_DELAY);
    const blockedUntil = delay ? new Date(now.getTime() + delay) : null;
    await tx
      .update(loginThrottle)
      .set({ failures, lastAttemptAt: now, blockedUntil })
      .where(eq(loginThrottle.key, key));
    return 0;
  });
  if (retryAfter > 0) throw new AppError(429, "too_many_attempts", { retryAfter });
}

export const resetAttempts = (db: Db, key: string) =>
  db.delete(loginThrottle).where(eq(loginThrottle.key, key));

/** Удачный вход не должен считаться неудачей для общего лимита по IP. */
export const releaseAttempt = (db: Db, key: string) =>
  db
    .update(loginThrottle)
    .set({ failures: sql`greatest(${loginThrottle.failures} - 1, 0)`, blockedUntil: null })
    .where(eq(loginThrottle.key, key));
