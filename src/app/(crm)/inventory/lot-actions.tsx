"use client";

import { ClipboardPen, PackageMinus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { NumberField, SelectField, TextAreaField, toNumber } from "@/components/fields";
import { formatNumber } from "@/components/format";
import styles from "@/components/table.module.css";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import type { LotView } from "@/server/stock/service";

type Lot = Pick<LotView, "id" | "remaining" | "state">;
type DrawerProps = { lot: Lot; onClose: () => void };
const REASONS = ["damaged", "expired", "lost", "other"] as const;

export function LotActions({ lot }: { lot: Lot }) {
  const t = useTranslations("inventory");
  const [open, setOpen] = useState<"writeOff" | "adjust" | null>(null);
  const close = () => setOpen(null);
  return (
    <div>
      {lot.remaining > 0 && (
        <button type="button" className={styles.icon} aria-label={t("writeOff")} title={t("writeOff")} onClick={() => setOpen("writeOff")}>
          <PackageMinus size={19} aria-hidden />
        </button>
      )}
      <button type="button" className={styles.icon} aria-label={t("adjust")} title={t("adjust")} onClick={() => setOpen("adjust")}>
        <ClipboardPen size={19} aria-hidden />
      </button>
      {open === "writeOff" && <WriteOffDrawer lot={lot} onClose={close} />}
      {open === "adjust" && <AdjustDrawer lot={lot} onClose={close} />}
    </div>
  );
}

function WriteOffDrawer({ lot, onClose }: DrawerProps) {
  const t = useTranslations("inventory");
  const router = useRouter();
  const toast = useToast();
  const isExpired = lot.state === "expired";
  const { form, set, bind, send, pending, error } = useForm({
    quantity: isExpired ? String(lot.remaining) : "",
    reason: isExpired ? "expired" : "damaged",
    comment: "",
  });
  const left = lot.remaining - Number(form.quantity);

  async function submit() {
    const quantity = toNumber(form.quantity);
    const saved = await send("/stock/write-offs", "POST", { ...form, lotId: lot.id, quantity });
    if (!saved) return false;
    toast(t("writtenOff", { value: formatNumber(quantity ?? 0) }));
    router.refresh();
    return true;
  }

  return (
    <Drawer title={t("writeOffTitle")} submitLabel={t("writeOff")} pending={pending} error={error} onSubmit={submit} onClose={onClose}>
      <NumberField
        label={t("quantity")}
        hint={left >= 0 ? t("willRemain", { value: formatNumber(left) }) : undefined}
        autoFocus
        {...bind("quantity")}
        onChange={(quantity) => set({ quantity })}
      />
      <SelectField label={t("reason")} {...bind("reason")}>
        {REASONS.map((reason) => (
          <option key={reason} value={reason}>{t(`reasons.${reason}`)}</option>
        ))}
      </SelectField>
      <TextAreaField label={t("comment")} hint={form.reason === "other" ? t("commentRequired") : undefined} {...bind("comment")} />
    </Drawer>
  );
}

function AdjustDrawer({ lot, onClose }: DrawerProps) {
  const t = useTranslations("inventory");
  const router = useRouter();
  const toast = useToast();
  const { form, set, bind, send, pending, error } = useForm({ actual: "", comment: "" });

  async function submit() {
    const body = { lotId: lot.id, expected: lot.remaining, actual: toNumber(form.actual), comment: form.comment };
    const saved = await send("/stock/adjustments", "POST", body);
    if (!saved) return false;
    toast(t("adjusted"));
    router.refresh();
    return true;
  }

  return (
    <Drawer title={t("adjustTitle")} submitLabel={t("adjust")} pending={pending} error={error} onSubmit={submit} onClose={onClose}>
      <NumberField
        label={t("actual")}
        hint={t("actualHint", { value: formatNumber(lot.remaining) })}
        autoFocus
        {...bind("actual")}
        onChange={(actual) => set({ actual })}
      />
      <TextAreaField label={t("adjustReason")} hint={t("adjustReasonHint")} {...bind("comment")} />
    </Drawer>
  );
}
