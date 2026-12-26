"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useState, type FormEvent } from "react";
import { callApi } from "@/components/api";
import { FormError, PasswordField, TextField } from "@/components/fields";
import { Logo } from "@/components/logo";
import { Preferences } from "@/components/preferences";
import type { Locale, Theme } from "@/i18n/config";
import background from "./background.jpg";
import styles from "./login.module.css";
import { Vessels } from "./vessels";

export type DayPart = "morning" | "day" | "evening";

export function LoginScreen({ theme, dayPart }: { theme: Theme; dayPart: DayPart }) {
  const t = useTranslations("login");
  const common = useTranslations("common");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [chosen, setChosen] = useState<{ locale?: Locale; theme?: Theme }>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    const result = await callApi<{ mustChangePassword: boolean }>(
      "/auth/login",
      "POST",
      { login, password, ...chosen },
      common("networkError"),
    );
    if (!result.ok) {
      setError(result.error.message);
      setPending(false);
      return;
    }
    // Полная загрузка: применяются язык и тема сотрудника, кеш прошлого входа не остаётся.
    window.location.assign(result.data.mustChangePassword ? "/change-password" : "/");
  }

  return (
    <div className={styles.screen}>
      <div className={styles.photo}>
        <div className={styles.shot}>
          <Image src={background} alt="" fill preload placeholder="blur" sizes="(max-width: 860px) 510px, 82vw" />
        </div>
      </div>
      <section className={styles.scene}>
        <p className={styles.brand}>
          <Logo /> {common("appName")}
        </p>
        <p className={styles.claim}>{t("claim")}</p>
        <Vessels filled={Number(login.trim() !== "") + Number(password !== "")} />
      </section>
      <main className={styles.panel}>
        <Preferences theme={theme} onChange={(change) => setChosen((current) => ({ ...current, ...change }))} />
        {/* method=post: если скрипт не загрузился, пароль не попадёт в адрес страницы */}
        <form method="post" className={styles.form} onSubmit={submit}>
          <header>
            <h1>{t(`greeting.${dayPart}`)}</h1>
            <p>{t("title")}</p>
          </header>
          <FormError>{error}</FormError>
          <TextField
            label={t("login")}
            name="login"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            required
            value={login}
            onChange={(event) => setLogin(event.target.value)}
          />
          <PasswordField
            label={t("password")}
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button className="button primary" disabled={pending}>
            {t(pending ? "submitting" : "submit")}
          </button>
          <p className={styles.help}>{t("help")}</p>
        </form>
      </main>
    </div>
  );
}
