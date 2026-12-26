"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { NumberField, TextAreaField, toNumber } from "@/components/fields";
import { formatNumber } from "@/components/format";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";

type Props = { courier: { id: string; fullName: string; amount: number } };

export function HandoverButton(props: Props) {
  const t = useTranslations("finance");
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className="button" onClick={() => setIsOpen(true)}>{t("accept")}</button>
      {isOpen && <HandoverDrawer {...props} onClose={() => setIsOpen(false)} />}
    </>
  );
}

function HandoverDrawer({ courier, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const toast = useToast();
  const { form, set, bind, send, pending, error } = useForm({ amount: String(courier.amount), comment: "" });

  async function submit() {
    const saved = await send("/cash-handovers", "POST", { ...form, amount: toNumber(form.amount), courierId: courier.id });
    if (!saved) return false;
    toast(t("finance.accepted"));
    router.refresh();
    return true;
  }

  return (
    <Drawer title={t("finance.acceptTitle")} submitLabel={t("finance.accept")} pending={pending} error={error} onSubmit={submit} onClose={onClose}>
      <p>{t("finance.acceptHint", { name: courier.fullName })}</p>
      <NumberField label={t("orders.amount")} hint={t("orders.upTo", { value: formatNumber(courier.amount) })} autoFocus {...bind("amount")} onChange={(amount) => set({ amount })} />
      <TextAreaField label={t("orders.comment")} {...bind("comment")} />
    </Drawer>
  );
}
