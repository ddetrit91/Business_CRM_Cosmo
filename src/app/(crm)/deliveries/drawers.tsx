"use client";

import { CalendarClock, Pencil, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Drawer } from "@/components/drawer";
import { DrawerButton, useFinish } from "@/components/drawer-button";
import { NumberField, SelectField, TextAreaField, TextField } from "@/components/fields";
import { formatNumber } from "@/components/format";
import { useForm } from "@/components/use-form";
import { today } from "@/server/dates";
import type { OrderCard } from "@/server/orders/queries";
import orderStyles from "../orders/orders.module.css";
import styles from "./deliveries.module.css";
import { PhotoField, uploadPhotos, type Snapshot } from "./photo-field";

export type Person = { id: string; fullName: string };
type Plan = { id: string; courierId: string; plannedOn: string; plannedFrom: string | null; plannedTo: string | null; note: string | null };

export const REASONS = ["no_answer", "refused", "wrong_address", "no_money", "other"] as const;

type PlanProps = { orderId: string; delivery?: Plan; couriers: Person[]; day?: string };

/** Назначить курьера, а пока товар на складе — изменить или отменить назначение. */
export function PlanButtons({ delivery, ...props }: PlanProps) {
  const t = useTranslations("delivery");
  return (
    <div className={orderStyles.buttons}>
      <DrawerButton label={t(delivery ? "change" : "assign")} icon={delivery ? <Pencil size={18} aria-hidden /> : <CalendarClock size={18} aria-hidden />}>
        {(close) => <PlanDrawer {...props} delivery={delivery} onClose={close} />}
      </DrawerButton>
      {delivery && (
        <ActionButton path={`/deliveries/${delivery.id}`} method="DELETE" done={t("unassigned")} confirm>
          <X size={18} aria-hidden /> {t("unassign")}
        </ActionButton>
      )}
    </div>
  );
}

function PlanDrawer({ orderId, delivery, couriers, day, onClose }: PlanProps & { onClose: () => void }) {
  const t = useTranslations("delivery");
  const common = useTranslations("common");
  const finish = useFinish();
  const firstDay = today();
  const { form, bind, send, pending, error } = useForm({
    courierId: delivery?.courierId ?? (couriers.length === 1 ? couriers[0]!.id : ""),
    plannedOn: delivery?.plannedOn ?? (day && day > firstDay ? day : firstDay),
    plannedFrom: delivery?.plannedFrom ?? "",
    plannedTo: delivery?.plannedTo ?? "",
    note: delivery?.note ?? "",
  });
  return (
    <Drawer
      title={t("assignTitle")}
      submitLabel={delivery ? common("save") : t("assign")}
      pending={pending}
      error={error}
      onSubmit={async () =>
        delivery
          ? finish(await send(`/deliveries/${delivery.id}`, "PATCH", form), t("changed"))
          : finish(await send("/deliveries", "POST", { ...form, orderId }), t("assigned"))
      }
      onClose={onClose}
    >
      <SelectField label={t("courier")} hint={couriers.length === 0 ? t("noCouriers") : undefined} autoFocus {...bind("courierId")}>
        <option value="">{t("chooseCourier")}</option>
        {couriers.map((courier) => (
          <option key={courier.id} value={courier.id}>{courier.fullName}</option>
        ))}
      </SelectField>
      <TextField label={t("day")} type="date" min={firstDay} {...bind("plannedOn")} />
      <div className={styles.interval}>
        <TextField label={t("from")} type="time" {...bind("plannedFrom")} />
        <TextField label={t("to")} type="time" {...bind("plannedTo")} />
      </div>
      <TextAreaField label={t("note")} hint={t("noteHint")} {...bind("note")} />
    </Drawer>
  );
}

type ResultProps = { deliveryId: string; onClose: () => void };

/** Администратор отмечает результат за курьера, например когда у того сел телефон. */
export function DeliverDrawer({ order, deliveryId, onClose }: ResultProps & { order: OrderCard }) {
  const t = useTranslations("orders");
  const common = useTranslations("common");
  const finish = useFinish();
  const money = (value: number) => common("money", { value: formatNumber(value) });
  const toCollect = order.paymentPlan === "cash_on_delivery" ? Math.max(0, order.remaining) : 0;
  const { form, set, bind, send, pending, error, fieldErrors, clearErrors } = useForm({ recipientType: "client", recipientName: "", received: String(toCollect || ""), method: "cash", comment: "" });
  const [photos, setPhotos] = useState<Snapshot[]>([]);
  const [uploadError, setUploadError] = useState("");
  const isOther = form.recipientType === "other";
  const willBePaid = order.remaining - Number(form.received) <= 0;

  async function submit() {
    setUploadError("");
    const uploaded = await uploadPhotos(deliveryId, photos, common("networkError"));
    if (!uploaded.ok) {
      setUploadError(uploaded.error.message);
      return false;
    }
    return finish(await send(`/deliveries/${deliveryId}/complete`, "POST", { ...form, received: toCollect > 0 ? Number(form.received) : 0 }), t("delivered"));
  }

  return (
    <Drawer title={t("deliverTitle")} submitLabel={t("deliver")} pending={pending} error={uploadError || error} onSubmit={submit} onClose={onClose}>
      <SelectField label={t("recipient")} {...bind("recipientType")}>
        <option value="client">{t("recipientClient")}</option>
        <option value="other">{t("recipientOther")}</option>
      </SelectField>
      {isOther && <TextField label={t("recipientName")} {...bind("recipientName")} />}
      {toCollect > 0 && (
        <>
          <NumberField label={t("receivedByCourier")} hint={t("toCollect", { value: money(toCollect) })} {...bind("received")} onChange={(received) => set({ received })} />
          <SelectField label={t("method")} {...bind("method")}>
            <option value="cash">{t("methods.cash")}</option>
            <option value="card_terminal">{t("methods.card_terminal")}</option>
          </SelectField>
        </>
      )}
      <PhotoField
        photos={photos}
        uploaded={order.deliveries.find((item) => item.id === deliveryId)?.photos.length ?? 0}
        isNeeded={isOther}
        error={fieldErrors.photo}
        onChange={(next) => {
          setPhotos(next);
          clearErrors(["photo"]);
        }}
      />
      <TextAreaField label={t("comment")} {...bind("comment")} />
      <p className={orderStyles.note}>{t("effectSold")}</p>
      {order.bonusExpected > 0 && <p className={orderStyles.note}>{t(willBePaid ? "effectAccrue" : "effectAccrueLater", { value: formatNumber(order.bonusExpected) })}</p>}
    </Drawer>
  );
}

export function FailDrawer({ deliveryId, onClose }: ResultProps) {
  const t = useTranslations("delivery");
  const finish = useFinish();
  const { form, bind, send, pending, error } = useForm({ reason: "no_answer", comment: "" });
  return (
    <Drawer
      title={t("failTitle")}
      submitLabel={t("failSubmit")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/deliveries/${deliveryId}/fail`, "POST", form), t("failed"))}
      onClose={onClose}
    >
      <SelectField label={t("failReason")} autoFocus {...bind("reason")}>
        {REASONS.map((reason) => (
          <option key={reason} value={reason}>{t(`reasons.${reason}`)}</option>
        ))}
      </SelectField>
      <TextAreaField label={t("comment")} {...bind("comment")} />
      <p>{t("keepGoods")}</p>
    </Drawer>
  );
}

export function AcceptDrawer({ deliveryId, onClose }: ResultProps) {
  const t = useTranslations("delivery");
  const orders = useTranslations("orders");
  const finish = useFinish();
  const { form, bind, send, pending, error } = useForm({ next: "retry", reason: "" });
  const isRetry = form.next === "retry";
  return (
    <Drawer
      title={t("acceptTitle")}
      submitLabel={t("accept")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/deliveries/${deliveryId}/accept-return`, "POST", form), t(isRetry ? "accepted" : "acceptedCancelled"))}
      onClose={onClose}
    >
      <p>{t("checkGoods")}</p>
      <SelectField label={t("next")} autoFocus {...bind("next")}>
        <option value="retry">{t("nextRetry")}</option>
        <option value="cancel">{t("nextCancel")}</option>
      </SelectField>
      {!isRetry && <TextAreaField label={orders("cancelReason")} {...bind("reason")} />}
      <p>{orders("willChange")}</p>
      <ul className={orderStyles.effects} aria-live="polite">
        <li>{t("effectReturn")}</li>
        <li>{t(isRetry ? "effectReserveAgain" : "effectStaysFree")}</li>
        <li>{t(isRetry ? "effectPacking" : "effectCancelled")}</li>
      </ul>
    </Drawer>
  );
}
