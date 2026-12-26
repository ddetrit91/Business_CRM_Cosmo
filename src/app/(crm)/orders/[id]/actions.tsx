"use client";

import { Banknote, CheckCheck, PackageCheck, PackageX, Pencil, Trash2, Truck, Undo2, XCircle } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ActionButton } from "@/components/action-button";
import { Drawer } from "@/components/drawer";
import { DrawerButton, useFinish } from "@/components/drawer-button";
import { NumberField, SelectField, TextAreaField, toNumber } from "@/components/fields";
import { formatDay, formatNumber, localName } from "@/components/format";
import table from "@/components/table.module.css";
import { useForm } from "@/components/use-form";
import type { OrderCard } from "@/server/orders/queries";
import { AcceptDrawer, DeliverDrawer, FailDrawer } from "../../deliveries/drawers";
import styles from "../orders.module.css";
import { LinkButton } from "./online";

type Person = { id: string; fullName: string };
type PickLot = { productId: string; lotNumber: string | null; expiresOn: string | null; quantity: number };
type Props = { order: OrderCard; isAdmin: boolean; couriers: Person[]; picks: PickLot[] };
type DrawerProps = { order: OrderCard; onClose: () => void };

function useMoney() {
  const common = useTranslations("common");
  return (value: number) => common("money", { value: formatNumber(value) });
}

/** Главная кнопка — следующий шаг заказа. Остальные действия рядом. */
export function OrderActions({ order, isAdmin, couriers, picks }: Props) {
  const t = useTranslations("orders");
  const words = useTranslations("delivery");
  const { status } = order;
  const delivery = order.deliveries[0];
  const canChange = order.canEdit && (status === "draft" || status === "confirmed" || status === "packing");
  const primary = "button primary";
  return (
    <>
      {order.canEdit && status === "draft" && (
        <DrawerButton label={t("confirm")} icon={<CheckCheck size={18} aria-hidden />} className={primary}>
          {(close) => <ConfirmDrawer order={order} onClose={close} />}
        </DrawerButton>
      )}
      {order.canEdit && status === "confirmed" && (
        <DrawerButton label={t("pack")} icon={<CheckCheck size={18} aria-hidden />} className={primary}>
          {(close) => <PackDrawer order={order} picks={picks} onClose={close} />}
        </DrawerButton>
      )}
      {order.canEdit && status === "packing" && (
        <DrawerButton label={t("ship")} icon={<Truck size={18} aria-hidden />} className={primary}>
          {(close) => <ShipDrawer order={order} couriers={couriers} picks={picks} onClose={close} />}
        </DrawerButton>
      )}
      {isAdmin && delivery?.status === "in_transit" && (
        <>
          <DrawerButton label={t("deliver")} icon={<CheckCheck size={18} aria-hidden />} className={primary}>
            {(close) => <DeliverDrawer order={order} deliveryId={delivery.id} onClose={close} />}
          </DrawerButton>
          <DrawerButton label={words("fail")} icon={<PackageX size={18} aria-hidden />}>
            {(close) => <FailDrawer deliveryId={delivery.id} onClose={close} />}
          </DrawerButton>
        </>
      )}
      {order.canEdit && delivery?.status === "failed" && (
        <DrawerButton label={words("accept")} icon={<PackageCheck size={18} aria-hidden />} className={primary}>
          {(close) => <AcceptDrawer deliveryId={delivery.id} onClose={close} />}
        </DrawerButton>
      )}
      {canChange && (
        <Link href={`/orders/${order.id}/edit`} className="button">
          <Pencil size={18} aria-hidden /> {t("edit")}
        </Link>
      )}
      {canChange && status !== "draft" && (
        <DrawerButton label={t("cancel")} icon={<XCircle size={18} aria-hidden />}>
          {(close) => <CancelDrawer order={order} onClose={close} />}
        </DrawerButton>
      )}
      {order.canEdit && status === "draft" && (
        <ActionButton path={`/orders/${order.id}`} method="DELETE" done={t("deleted")} confirm next="/orders">
          <Trash2 size={18} aria-hidden /> {t("delete")}
        </ActionButton>
      )}
    </>
  );
}

function ConfirmDrawer({ order, onClose }: DrawerProps) {
  const t = useTranslations("orders");
  const locale = useLocale();
  const money = useMoney();
  const finish = useFinish();
  const { send, pending, error, fieldErrors } = useForm({});
  const short = order.items.filter((item) => item.quantity > item.available);
  const count = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const errors = useTranslations("errors");
  const credit = order.paymentPlan === "credit" ? order.client.money : null;
  const creditFree = credit ? Math.max(0, credit.creditLimit - credit.debt - credit.committed) : 0;
  const isOverCredit = credit !== null && order.total > creditFree;
  return (
    <Drawer
      title={t("confirmTitle")}
      submitLabel={t("confirm")}
      pending={pending}
      // Полей в панели нет, поэтому причину отказа показываем целиком.
      error={Object.values(fieldErrors)[0] ?? error}
      onSubmit={async () => finish(await send(`/orders/${order.id}/confirm`, "POST", { version: order.version, total: order.total }), t("confirmed"))}
      onClose={onClose}
    >
      <p>{t("willChange")}</p>
      <ul className={styles.effects}>
        <li>{t("effectReserve", { count })}</li>
        <li>{t("effectCharge", { value: money(order.total) })}</li>
        {order.bonusSpent > 0 && <li>{t("effectSpend", { value: formatNumber(order.bonusSpent) })}</li>}
        {credit && !isOverCredit && <li>{t("effectCredit", { left: formatNumber(creditFree - order.total), limit: formatNumber(credit.creditLimit) })}</li>}
      </ul>
      {credit && isOverCredit && !error && <p className={styles.problem}>{errors("credit_limit", { amount: formatNumber(order.total), available: formatNumber(creditFree), limit: formatNumber(credit.creditLimit) })}</p>}
      {!order.address && <p className={styles.problem}>{t("needAddress")}</p>}
      {short.map((item) => (
        <p key={item.id} className={styles.problem}>{t("shortItem", { name: localName(locale, item), available: item.available, quantity: item.quantity })}</p>
      ))}
    </Drawer>
  );
}

/** Какую партию взять с полки: первой уходит та, у которой срок раньше. */
function Picks({ order, picks }: { order: OrderCard; picks: PickLot[] }) {
  const t = useTranslations("orders");
  const locale = useLocale();
  return (
    <ul className={styles.picks}>
      {order.items.map((item) => (
        <li key={item.id}>
          <strong>{t("pickItem", { name: localName(locale, item), quantity: item.quantity })}</strong>
          {picks
            .filter((pick) => pick.productId === item.productId && (pick.lotNumber || pick.expiresOn))
            .map((pick, index) => (
              <small key={index}>
                {[pick.lotNumber && t("pickLot", { number: pick.lotNumber }), pick.expiresOn && t("pickExpiry", { date: formatDay(pick.expiresOn) }), t("pieces", { value: pick.quantity })].filter(Boolean).join(", ")}
              </small>
            ))}
        </li>
      ))}
    </ul>
  );
}

function PackDrawer({ order, picks, onClose }: DrawerProps & { picks: PickLot[] }) {
  const t = useTranslations("orders");
  const finish = useFinish();
  const { send, pending, error } = useForm({});
  return (
    <Drawer
      title={t("packTitle")}
      submitLabel={t("pack")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/orders/${order.id}/pack`, "POST", { version: order.version }), t("packed"))}
      onClose={onClose}
    >
      <p>{t("packHint")}</p>
      <Picks order={order} picks={picks} />
    </Drawer>
  );
}

function ShipDrawer({ order, couriers, picks, onClose }: DrawerProps & { couriers: Person[]; picks: PickLot[] }) {
  const t = useTranslations("orders");
  const money = useMoney();
  const finish = useFinish();
  const words = useTranslations("delivery");
  const planned = order.deliveries.find((delivery) => delivery.status === "assigned");
  const { form, bind, send, pending, error } = useForm({
    courierId: planned?.courierId ?? (couriers.length === 1 ? couriers[0]!.id : ""),
    note: planned?.note ?? "",
  });
  const errors = useTranslations("errors");
  const isCash = order.paymentPlan === "cash_on_delivery" && order.remaining > 0;
  const isDebt = !isCash && order.remaining > 0;
  const { debt = 0, creditLimit = 0 } = order.client.money ?? {};
  const amount = formatNumber(order.remaining);
  const isOverLimit = isDebt && debt + order.remaining > creditLimit;
  return (
    <Drawer
      title={t("shipTitle")}
      submitLabel={t("ship")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/orders/${order.id}/ship`, "POST", { ...form, version: order.version }), t("shipped"))}
      onClose={onClose}
    >
      <SelectField label={t("courier")} hint={couriers.length === 0 ? t("noCouriers") : undefined} autoFocus {...bind("courierId")}>
        <option value="">{t("chooseCourier")}</option>
        {couriers.map((courier) => (
          <option key={courier.id} value={courier.id}>{courier.fullName}</option>
        ))}
      </SelectField>
      <TextAreaField label={words("note")} hint={words("noteHint")} {...bind("note")} />
      <p>{t("willChange")}</p>
      <ul className={styles.effects}>
        <li>{t("effectShip")}</li>
        {isCash && <li>{t("effectCollect", { value: money(order.remaining) })}</li>}
        {isDebt && order.paymentPlan === "credit" && !isOverLimit && <li>{t("effectDebt", { value: money(order.remaining), limit: formatNumber(creditLimit) })}</li>}
      </ul>
      {isDebt && order.paymentPlan === "prepaid" && !error && <p className={styles.problem}>{errors("order_not_paid", { amount })}</p>}
      {isOverLimit && order.paymentPlan === "credit" && !error && (
        <p className={styles.problem}>{errors("order_over_limit", { amount, debt: formatNumber(debt), limit: formatNumber(creditLimit) })}</p>
      )}
      <Picks order={order} picks={picks} />
    </Drawer>
  );
}

function CancelDrawer({ order, onClose }: DrawerProps) {
  const t = useTranslations("orders");
  const money = useMoney();
  const finish = useFinish();
  const { form, bind, send, pending, error } = useForm({ reason: "" });
  return (
    <Drawer
      title={t("cancelTitle")}
      submitLabel={t("cancel")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/orders/${order.id}/cancel`, "POST", { ...form, version: order.version }), t("cancelled"))}
      onClose={onClose}
    >
      <TextAreaField label={t("cancelReason")} autoFocus {...bind("reason")} />
      <p>{t("willChange")}</p>
      <ul className={styles.effects}>
        <li>{t("effectRelease")}</li>
        {order.bonusSpent > 0 && <li>{t("effectRestore", { value: formatNumber(order.bonusSpent) })}</li>}
        {order.received > 0 && <li>{t("effectRefund", { value: money(order.received) })}</li>}
      </ul>
    </Drawer>
  );
}

const PAYMENT_METHODS = ["cash", "card_terminal", "bank_transfer"] as const;
const REFUND_METHODS = ["cash", "bank_transfer"] as const;

/** Приём оплаты и возврат переплаты: одна форма, разное направление денег. */
export function MoneyButtons({ order, isAdmin }: { order: OrderCard; isAdmin: boolean }) {
  const t = useTranslations("orders");
  const isOpen = ["confirmed", "packing", "shipping", "delivered"].includes(order.status);
  const { isEnabled, links, refundable } = order.online;
  const hasLink = links.some((link) => ["creating", "active", "processing"].includes(link.status));
  return (
    <div className={styles.buttons}>
      {order.canEdit && isOpen && order.remaining > 0 && (
        <DrawerButton label={t("pay")} icon={<Banknote size={18} aria-hidden />}>
          {(close) => <MoneyDrawer order={order} kind="payments" amount={order.remaining} onClose={close} />}
        </DrawerButton>
      )}
      {order.canEdit && isOpen && order.remaining > 0 && isEnabled && !hasLink && <LinkButton order={order} />}
      {isAdmin && refundable > 0 && (
        <DrawerButton label={t("refund")} icon={<Undo2 size={18} aria-hidden />}>
          {(close) => <MoneyDrawer order={order} kind="refunds" amount={refundable} onClose={close} />}
        </DrawerButton>
      )}
    </div>
  );
}

function MoneyDrawer({ kind, amount, order, onClose }: DrawerProps & { kind: "payments" | "refunds"; amount: number }) {
  const t = useTranslations("orders");
  const money = useMoney();
  const finish = useFinish();
  const online = useTranslations("online");
  const isRefund = kind === "refunds";
  const { isEnabled, refundableOnline } = order.online;
  const canReturnToCard = isRefund && isEnabled && refundableOnline > 0;
  const { form, set, bind, send, pending, error } = useForm({ amount: String(canReturnToCard ? refundableOnline : amount), method: canReturnToCard ? "online" : "cash", comment: "" });
  const methods = !isRefund ? PAYMENT_METHODS : canReturnToCard ? (["online", ...REFUND_METHODS] as const) : REFUND_METHODS;
  const isOnline = form.method === "online";
  return (
    <Drawer
      title={t(isRefund ? "refundTitle" : "payTitle")}
      submitLabel={t(isRefund ? "refund" : "pay")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/orders/${order.id}/${kind}`, "POST", { ...form, amount: toNumber(form.amount) }), isOnline ? online("refundSent") : t(isRefund ? "refunded" : "paid"))}
      onClose={onClose}
    >
      <NumberField label={t("amount")} hint={t(isRefund ? "refundHint" : "payHint", { value: money(isOnline ? refundableOnline : amount) })} autoFocus {...bind("amount")} onChange={(value) => set({ amount: value })} />
      <SelectField label={t("method")} {...bind("method")}>
        {methods.map((method) => (
          <option key={method} value={method}>{t(`methods.${method}`)}</option>
        ))}
      </SelectField>
      <TextAreaField label={t("comment")} {...bind("comment")} />
    </Drawer>
  );
}

export function ReverseButton({ transactionId }: { transactionId: string }) {
  const t = useTranslations("orders");
  return (
    <DrawerButton label={t("reverse")} icon={<Undo2 size={17} aria-hidden />} className={table.icon} iconOnly>
      {(close) => <ReverseDrawer transactionId={transactionId} onClose={close} />}
    </DrawerButton>
  );
}

function ReverseDrawer({ transactionId, onClose }: { transactionId: string; onClose: () => void }) {
  const t = useTranslations("orders");
  const finish = useFinish();
  const { form, bind, send, pending, error } = useForm({ comment: "" });
  return (
    <Drawer
      title={t("reverse")}
      submitLabel={t("reverseSubmit")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send(`/finance/transactions/${transactionId}/reverse`, "POST", form), t("reversed"))}
      onClose={onClose}
    >
      <p>{t("reverseHint")}</p>
      <TextAreaField label={t("reverseReason")} autoFocus {...bind("comment")} />
    </Drawer>
  );
}
