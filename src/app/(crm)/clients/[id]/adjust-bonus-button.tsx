"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { NumberField, SelectField, TextAreaField } from "@/components/fields";
import { formatNumber } from "@/components/format";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";

type Props = { clientId: string; balance: number };

export function AdjustBonusButton(props: Props) {
  const t = useTranslations("clients");
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className="button" onClick={() => setIsOpen(true)}>{t("adjustBonus")}</button>
      {isOpen && <AdjustDrawer {...props} onClose={() => setIsOpen(false)} />}
    </>
  );
}

function AdjustDrawer({ clientId, balance, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations("clients");
  const router = useRouter();
  const toast = useToast();
  const { form, set, bind, send, pending, error } = useForm({ direction: "add", delta: "", comment: "" });
  const delta = Number(form.delta) * (form.direction === "add" ? 1 : -1);

  async function submit() {
    const saved = await send(`/clients/${clientId}/bonuses/adjust`, "POST", { delta, comment: form.comment });
    if (!saved) return false;
    toast(t("bonusAdjusted"));
    router.refresh();
    return true;
  }

  return (
    <Drawer title={t("adjustBonusTitle")} submitLabel={t("adjustBonusSubmit")} pending={pending} error={error} onSubmit={submit} onClose={onClose}>
      <SelectField label={t("bonusDirection")} {...bind("direction")}>
        <option value="add">{t("bonusAdd")}</option>
        <option value="remove">{t("bonusRemove")}</option>
      </SelectField>
      <NumberField label={t("bonusAmount")} hint={t("bonusWillBe", { value: formatNumber(balance + delta) })} {...bind("delta")} onChange={(value) => set({ delta: value })} />
      <TextAreaField label={t("bonusReason")} {...bind("comment")} />
    </Drawer>
  );
}
