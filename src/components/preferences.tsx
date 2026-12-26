"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { DESIGNS, LOCALES, MENUS, THEMES, type Design, type Locale, type Menu, type Theme } from "@/i18n/config";
import { callApi } from "./api";
import { LOCALE_NAMES } from "./locale-names";
import styles from "./preferences.module.css";

const THEME_ICONS = { light: Sun, dark: Moon, system: Monitor };

type Change = { locale?: Locale; theme?: Theme; design?: Design; menu?: Menu };
type Props = { theme: Theme; design?: Design; menu?: Menu; onChange?: (change: Change) => void };

/** Выбор вида и меню показывается, только если они переданы: на странице входа он не нужен. */
export function Preferences({ theme: initialTheme, design: initialDesign, menu: initialMenu, onChange }: Props) {
  const t = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const [theme, setTheme] = useState(initialTheme);
  const [design, setDesign] = useState(initialDesign);
  const [menu, setMenu] = useState(initialMenu);
  const [error, setError] = useState("");

  async function save(change: Change) {
    onChange?.(change); // сразу: войти могут раньше, чем ответит сервер
    const result = await callApi("/preferences", "PATCH", change, t("networkError"));
    setError(result.ok ? "" : result.error.message);
    if (result.ok) router.refresh();
    return result.ok;
  }

  async function chooseTheme(next: Theme) {
    const previous = theme;
    const apply = (value: Theme) => {
      setTheme(value);
      document.documentElement.dataset.theme = value;
    };
    apply(next);
    if (!(await save({ theme: next }))) apply(previous);
  }

  async function chooseDesign(next: Design) {
    const previous = design;
    const apply = (value: Design | undefined) => {
      setDesign(value);
      document.documentElement.dataset.design = value;
    };
    apply(next);
    if (!(await save({ design: next }))) apply(previous);
  }

  async function chooseMenu(next: Menu) {
    const previous = menu;
    const apply = (value: Menu | undefined) => {
      setMenu(value);
      document.documentElement.dataset.menu = value;
    };
    apply(next);
    if (!(await save({ menu: next }))) apply(previous);
  }

  return (
    <div className={styles.row}>
      <fieldset className={styles.group}>
        <legend>{t("language")}</legend>
        {LOCALES.map((value) => (
          <button key={value} type="button" lang={value} aria-pressed={value === locale} onClick={() => save({ locale: value })}>
            {LOCALE_NAMES[value]}
          </button>
        ))}
      </fieldset>
      <fieldset className={styles.group}>
        <legend>{t("theme")}</legend>
        {THEMES.map((value) => {
          const Icon = THEME_ICONS[value];
          return (
            <button
              key={value}
              type="button"
              aria-pressed={value === theme}
              aria-label={t(`themes.${value}`)}
              title={t(`themes.${value}`)}
              onClick={() => chooseTheme(value)}
            >
              <Icon size={17} aria-hidden />
            </button>
          );
        })}
      </fieldset>
      {design && (
        <fieldset className={styles.group}>
          <legend>{t("design")}</legend>
          {DESIGNS.map((value) => (
            <button key={value} type="button" aria-pressed={value === design} onClick={() => chooseDesign(value)}>
              {t(`designs.${value}`)}
            </button>
          ))}
        </fieldset>
      )}
      {menu && (
        <fieldset className={styles.group}>
          <legend>{t("menu")}</legend>
          {MENUS.map((value) => (
            <button key={value} type="button" aria-pressed={value === menu} onClick={() => chooseMenu(value)}>
              {t(`menus.${value}`)}
            </button>
          ))}
        </fieldset>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
  );
}
