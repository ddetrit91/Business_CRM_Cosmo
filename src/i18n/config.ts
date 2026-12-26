import ru from "./messages/ru.json";
import uz from "./messages/uz-Cyrl.json";

export type Messages = typeof ru;

export const LOCALES = ["ru", "uz-Cyrl"] as const;
export type Locale = (typeof LOCALES)[number];
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
/** new — с рисунками, classic — прежний вид без них. */
export const DESIGNS = ["new", "classic"] as const;
export type Design = (typeof DESIGNS)[number];
/** classic — обычное меню вплотную к краю, floating — плавающее с цветными полосками. */
export const MENUS = ["classic", "floating"] as const;
export type Menu = (typeof MENUS)[number];

export const LOCALE_COOKIE = "crm_locale";
export const THEME_COOKIE = "crm_theme";
export const DESIGN_COOKIE = "crm_design";
export const MENU_COOKIE = "crm_menu";
export const TIME_ZONE = "Asia/Tashkent";

// Присваивание проверяет, что в узбекском файле есть все ключи русского.
export const MESSAGES: Record<Locale, Messages> = { ru, "uz-Cyrl": uz };

export const toLocale = (value: string | undefined): Locale =>
  LOCALES.find((locale) => locale === value) ?? "ru";
export const toTheme = (value: string | undefined): Theme =>
  THEMES.find((theme) => theme === value) ?? "system";
export const toDesign = (value: string | undefined): Design =>
  DESIGNS.find((design) => design === value) ?? "new";
export const toMenu = (value: string | undefined): Menu =>
  MENUS.find((menu) => menu === value) ?? "classic";
