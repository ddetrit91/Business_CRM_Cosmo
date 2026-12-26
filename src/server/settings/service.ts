import { z } from "zod";
import { changes, writeAudit } from "../audit/service";
import { assertAdmin, type Actor } from "../auth/actor";
import { today } from "../dates";
import type { Db } from "../db/client";
import { settings } from "../db/schema";

const percent = z.number("required").int("whole_number").min(0, "percent_range").max(100, "percent_range");

const schema = z.object({
  /** Пробный режим партий и сроков годности. */
  expiryTracking: z.boolean("invalid_value"),
  expiryWarningDays: z.number("required").int("whole_number").min(1, "quantity_min").max(730, "too_big"),
  /** Больше этого менеджер скидку дать не может. */
  managerDiscountPercent: percent,
  bonusAccrualPercent: percent,
  bonusSpendPercent: percent,
  bonusMonths: z.number("required").int("whole_number").min(1, "quantity_min").max(120, "too_big"),
  /** Через сколько дней после доставки долг считается просроченным. */
  overdueDays: z.number("required").int("whole_number").min(1, "quantity_min").max(365, "too_big"),
  /** Через сколько дней без покупок клиент попадает в «Давно не покупали». */
  inactiveDays: z.number("required").int("whole_number").min(1, "quantity_min").max(730, "too_big"),
  /** Сколько вопросов ассистенту сотрудник может задать за день. */
  aiQuestionsPerDay: z.number("required").int("whole_number").min(1, "quantity_min").max(1000, "too_big"),
});
export type Settings = z.infer<typeof schema>;
export const settingsInput = schema.partial();

const DEFAULTS: Settings = {
  expiryTracking: true,
  expiryWarningDays: 60,
  managerDiscountPercent: 0,
  bonusAccrualPercent: 2,
  bonusSpendPercent: 30,
  bonusMonths: 12,
  overdueDays: 14,
  inactiveDays: 60,
  aiQuestionsPerDay: 100,
};

export async function getSettings(db: Db): Promise<Settings> {
  const rows = await db.select().from(settings);
  return schema.parse({ ...DEFAULTS, ...Object.fromEntries(rows.map((row) => [row.key, row.value])) });
}

export async function readSettings(db: Db, actor: Actor) {
  assertAdmin(actor);
  return getSettings(db);
}

/** Товар со сроком раньше этого дня считается просроченным. Без учёта сроков просроченных нет. */
export const expiredBefore = ({ expiryTracking }: Settings) => (expiryTracking ? today() : null);

export async function updateSettings(db: Db, actor: Actor, input: z.infer<typeof settingsInput>) {
  assertAdmin(actor);
  return db.transaction(async (tx) => {
    const before = await getSettings(tx);
    const after = { ...before, ...input };
    const changed = changes(before, after);
    for (const [key, value] of Object.entries(changed.after)) {
      const updatedAt = new Date();
      await tx.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt } });
    }
    if (Object.keys(changed.after).length > 0) {
      await writeAudit(tx, { actorId: actor.id, action: "settings_updated", entityType: "settings", ...changed, ip: actor.ip });
    }
    return after;
  });
}
