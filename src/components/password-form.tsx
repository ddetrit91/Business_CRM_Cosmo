"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { callApi, type ApiError } from "./api";
import { FormError, PasswordField } from "./fields";
import styles from "./password-form.module.css";

export function PasswordForm({ redirectTo }: { redirectTo?: string }) {
  const t = useTranslations("changePassword");
  const common = useTranslations("common");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setDone(false);
    const body = Object.fromEntries(new FormData(form));
    const result = await callApi("/me/password", "POST", body, common("networkError"));
    if (result.ok && redirectTo) return window.location.assign(redirectTo);

    setPending(false);
    setError(result.ok ? null : result.error);
    if (result.ok) {
      setDone(true);
      form.reset();
    }
  }

  return (
    <form method="post" className={styles.form} onSubmit={submit}>
      <FormError>{error?.message}</FormError>
      <PasswordField
        label={t("current")}
        name="currentPassword"
        autoComplete="current-password"
        required
        error={error?.fields.currentPassword}
      />
      <PasswordField
        label={t("next")}
        name="newPassword"
        autoComplete="new-password"
        required
        hint={t("hint")}
        error={error?.fields.newPassword}
      />
      <button className="button primary" disabled={pending}>
        {pending ? common("saving") : t("submit")}
      </button>
      <p role="status" className={styles.done}>{done && t("done")}</p>
    </form>
  );
}
