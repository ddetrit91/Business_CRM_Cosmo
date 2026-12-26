"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { FormEvent } from "react";
import { CheckField, FormError, NumberField, toNumber } from "@/components/fields";
import table from "@/components/table.module.css";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import type { Settings } from "@/server/settings/service";
import styles from "./settings.module.css";

const NUMBERS = ["expiryWarningDays", "managerDiscountPercent", "bonusAccrualPercent", "bonusSpendPercent", "bonusMonths", "overdueDays", "inactiveDays", "aiQuestionsPerDay"] as const;
type NumberKey = (typeof NUMBERS)[number];

export function SettingsForm({ settings }: { settings: Settings }) {
  const t = useTranslations("settings");
  const common = useTranslations("common");
  const router = useRouter();
  const toast = useToast();
  const { form, set, bind, send, pending, error } = useForm({
    expiryTracking: settings.expiryTracking,
    ...(Object.fromEntries(NUMBERS.map((key) => [key, String(settings[key])])) as Record<NumberKey, string>),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const numbers = Object.fromEntries(NUMBERS.map((key) => [key, toNumber(form[key])]));
    const saved = await send("/settings", "PATCH", { expiryTracking: form.expiryTracking, ...numbers });
    if (!saved) return;
    toast(common("saved"));
    router.refresh();
  }

  const number = (key: NumberKey, hint?: string) => <NumberField label={t(key)} hint={hint} {...bind(key)} onChange={(value) => set({ [key]: value })} />;

  return (
    <form method="post" className={styles.form} onSubmit={submit} noValidate>
      <FormError>{error}</FormError>
      <section>
        <h2>{t("sales")}</h2>
        {number("managerDiscountPercent", t("managerDiscountHint"))}
        {number("bonusAccrualPercent", t("bonusAccrualHint"))}
        {number("bonusSpendPercent", t("bonusSpendHint"))}
        {number("bonusMonths")}
        {number("overdueDays", t("overdueHint"))}
        {number("inactiveDays", t("inactiveHint"))}
        {number("aiQuestionsPerDay", t("aiQuestionsHint"))}
      </section>
      <section>
        <h2>{t("expiry")}</h2>
        <p><span className={table.warn}>{t("trial")}</span></p>
        <CheckField label={t("expiryTracking")} hint={t("expiryTrackingHint")} checked={form.expiryTracking} onChange={(expiryTracking) => set({ expiryTracking })} />
        {number("expiryWarningDays", t("expiryWarningHint"))}
      </section>
      <button className="button primary" disabled={pending}>{pending ? common("saving") : common("save")}</button>
    </form>
  );
}
