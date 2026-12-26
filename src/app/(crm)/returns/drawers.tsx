"use client";

import { Check, PackageCheck, Undo2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Drawer } from "@/components/drawer";
import { DrawerButton, useFinish } from "@/components/drawer-button";
import { NumberField, SelectField, TextAreaField, toNumber } from "@/components/fields";
import { localName } from "@/components/format";
import { ActionButton } from "@/components/action-button";
import { useForm } from "@/components/use-form";
import { returnedPart } from "@/server/orders/calc";
import type { OrderCard } from "@/server/orders/queries";
import type { ReturnCard } from "@/server/returns/queries";
import orderStyles from "../orders/orders.module.css";
import { ReturnEffects } from "./effects";
import styles from "./returns.module.css";

const REASONS = ["damaged", "wrong_item", "not_needed", "other"] as const;
const amount = (value: string | undefined) => toNumber(value ?? "") || 0;

export function RequestReturnButton({ order }: { order: OrderCard }) {
  const t = useTranslations("returns");
  return (
    <div className={orderStyles.buttons}>
      <DrawerButton label={t("request")} icon={<Undo2 size={18} aria-hidden />}>
        {(close) => <RequestDrawer order={order} onClose={close} />}
      </DrawerButton>
    </div>
  );
}

function RequestDrawer({ order, onClose }: { order: OrderCard; onClose: () => void }) {
  const t = useTranslations("returns");
  const locale = useLocale();
  const finish = useFinish();
  const items = order.items.filter((item) => item.quantity > item.returned);
  const { form, set, bind, send, pending, error, fieldErrors, clearErrors } = useForm({
    reason: "",
    comment: "",
    quantities: Object.fromEntries(items.map((item) => [item.id, items.length === 1 ? "1" : ""])) as Record<string, string>,
  });
  // Сервер нумерует ошибки по отправленным строкам, а не по всем полям формы.
  const chosen = items.filter((item) => amount(form.quantities[item.id]) > 0);
  const parts = chosen.map((item) => returnedPart(item, item.returned, Math.min(amount(form.quantities[item.id]), item.quantity - item.returned)));
  const total = (key: "net" | "bonus") => parts.reduce((sum, part) => sum + part[key], 0);
  return (
    <Drawer
      title={t("requestTitle")}
      submitLabel={t("request")}
      pending={pending}
      error={fieldErrors.items ?? error}
      onSubmit={async () => {
        const saved = await send<{ number: string }>("/returns", "POST", {
          orderId: order.id,
          reason: form.reason || undefined,
          comment: form.comment,
          items: chosen.map((item) => ({ orderItemId: item.id, quantity: amount(form.quantities[item.id]) })),
        });
        return finish(saved, t("requested", { number: saved?.number ?? "" }));
      }}
      onClose={onClose}
    >
      {items.map((item, index) => {
        const position = chosen.indexOf(item);
        return (
          <NumberField
            key={item.id}
            label={t("howMany", { name: localName(locale, item) })}
            hint={t("upTo", { count: item.quantity - item.returned })}
            autoFocus={index === 0}
            value={form.quantities[item.id] ?? ""}
            error={position >= 0 ? fieldErrors[`items.${position}.quantity`] : undefined}
            onChange={(value) => {
              set({ quantities: { ...form.quantities, [item.id]: value } });
              clearErrors();
            }}
          />
        );
      })}
      <SelectField label={t("reason")} {...bind("reason")}>
        <option value="">—</option>
        {REASONS.map((reason) => (
          <option key={reason} value={reason}>{t(`reasons.${reason}`)}</option>
        ))}
      </SelectField>
      <TextAreaField label={t("comment")} {...bind("comment")} />
      {order.returnBasis && chosen.length > 0 && (
        <>
          <p>{t("estimate")}</p>
          <ReturnEffects basis={order.returnBasis} balance={order.client.money?.bonuses ?? null} remaining={order.remaining} net={total("net")} bonus={total("bonus")} />
        </>
      )}
      <p className={orderStyles.note}>{t("requestHint")}</p>
    </Drawer>
  );
}

/** Решение и приём товара — только у администратора. */
export function ReturnActions({ item }: { item: ReturnCard }) {
  const t = useTranslations("returns");
  const isOpen = item.status === "requested" || item.status === "approved";
  return (
    <>
      {item.status === "requested" && (
        <ActionButton path={`/returns/${item.id}/approve`} method="POST" done={t("approved")} className="button primary">
          <Check size={18} aria-hidden /> {t("approve")}
        </ActionButton>
      )}
      {item.status === "approved" && (
        <DrawerButton label={t("accept")} icon={<PackageCheck size={18} aria-hidden />} className="button primary">
          {(close) => <AcceptDrawer item={item} onClose={close} />}
        </DrawerButton>
      )}
      {isOpen && (
        <DrawerButton label={t("reject")} icon={<X size={18} aria-hidden />}>
          {(close) => <RejectDrawer id={item.id} onClose={close} />}
        </DrawerButton>
      )}
    </>
  );
}

function RejectDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("returns");
  const finish = useFinish();
  const { form, bind, send, pending, error } = useForm({ reason: "" });
  return (
    <Drawer title={t("rejectTitle")} submitLabel={t("reject")} pending={pending} error={error} onSubmit={async () => finish(await send(`/returns/${id}/reject`, "POST", form), t("rejected"))} onClose={onClose}>
      <TextAreaField label={t("rejectReason")} autoFocus {...bind("reason")} />
      <p className={orderStyles.note}>{t("rejectHint")}</p>
    </Drawer>
  );
}

/** Показывает итог до приёма: сколько вернётся на склад, спишется, уйдёт клиенту деньгами и баллами. */
function AcceptDrawer({ item, onClose }: { item: ReturnCard; onClose: () => void }) {
  const t = useTranslations("returns");
  const locale = useLocale();
  const finish = useFinish();
  const { form, set, send, pending, error, fieldErrors, clearErrors } = useForm({
    counts: Object.fromEntries(item.items.map((row) => [row.id, { good: String(row.quantity), damaged: "" }])) as Record<string, { good: string; damaged: string }>,
  });
  const rows = item.items.map((row) => {
    const good = amount(form.counts[row.id]?.good);
    const damaged = amount(form.counts[row.id]?.damaged);
    const count = Math.min(good + damaged, row.quantity);
    return { id: row.id, good, damaged, ...returnedPart({ quantity: row.bought, lineNet: row.lineNet, lineBonus: row.lineBonus }, row.returnedBefore, count) };
  });
  const total = (key: "good" | "damaged" | "net" | "bonus") => rows.reduce((sum, row) => sum + row[key], 0);
  const change = (id: string, part: Partial<{ good: string; damaged: string }>) => {
    set({ counts: { ...form.counts, [id]: { good: "", damaged: "", ...form.counts[id], ...part } } });
    clearErrors();
  };
  return (
    <Drawer
      title={t("acceptTitle")}
      submitLabel={t("accept")}
      pending={pending}
      error={fieldErrors.items ?? error}
      onSubmit={async () => finish(await send(`/returns/${item.id}/complete`, "POST", { items: rows.map(({ id, good, damaged }) => ({ id, good, damaged })) }), t("accepted"))}
      onClose={onClose}
    >
      <p>{t("acceptHint")}</p>
      {item.items.map((row, index) => (
        <fieldset key={row.id} className={styles.accept}>
          <legend>
            {localName(locale, row)} <small>{t("upTo", { count: row.quantity })}</small>
          </legend>
          <NumberField label={t("columns.good")} value={form.counts[row.id]?.good ?? ""} error={fieldErrors[`items.${index}.good`]} onChange={(good) => change(row.id, { good })} />
          <NumberField label={t("columns.damaged")} value={form.counts[row.id]?.damaged ?? ""} error={fieldErrors[`items.${index}.damaged`]} onChange={(damaged) => change(row.id, { damaged })} />
        </fieldset>
      ))}
      <p>{t("willHappen")}</p>
      {item.basis && <ReturnEffects basis={item.basis} balance={item.clientBalance} remaining={item.order.remaining} net={total("net")} bonus={total("bonus")} good={total("good")} damaged={total("damaged")} />}
    </Drawer>
  );
}
