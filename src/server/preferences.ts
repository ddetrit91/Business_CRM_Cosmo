import { eq } from "drizzle-orm";
import { z } from "zod";
import { DESIGN_COOKIE, DESIGNS, LOCALE_COOKIE, LOCALES, MENU_COOKIE, MENUS, THEME_COOKIE, THEMES } from "@/i18n/config";
import type { Actor } from "./auth/actor";
import type { Db } from "./db/client";
import { employees } from "./db/schema";
import { cookie } from "./http";

const YEAR = 365 * 24 * 3600;

export const preferencesInput = z.object({
  locale: z.enum(LOCALES, "invalid_value").optional(),
  theme: z.enum(THEMES, "invalid_value").optional(),
  design: z.enum(DESIGNS, "invalid_value").optional(),
  menu: z.enum(MENUS, "invalid_value").optional(),
});
export type Preferences = z.infer<typeof preferencesInput>;

/** Вид интерфейса и меню хранится только в браузере, язык и тема — ещё и за сотрудником. */
export async function savePreferences(db: Db, actor: Pick<Actor, "id"> | null, { locale, theme }: Preferences) {
  if (actor && (locale || theme)) {
    await db.update(employees).set({ locale, theme }).where(eq(employees.id, actor.id));
  }
}

export const preferenceCookies = ({ locale, theme, design, menu }: Preferences) => [
  ...(locale ? [cookie(LOCALE_COOKIE, locale, { maxAge: YEAR })] : []),
  ...(theme ? [cookie(THEME_COOKIE, theme, { maxAge: YEAR })] : []),
  ...(design ? [cookie(DESIGN_COOKIE, design, { maxAge: YEAR })] : []),
  ...(menu ? [cookie(MENU_COOKIE, menu, { maxAge: YEAR })] : []),
];
