"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { FormError, NumberField, SelectField, TextAreaField, TextField, toNumber } from "@/components/fields";
import { formatDay, formatNumber, formatPhone, localName } from "@/components/format";
import { PointField } from "@/components/map/point-field";
import table from "@/components/table.module.css";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import { calculate, keptDiscount, percentOf } from "@/server/orders/calc";
import type { OrderCard, OrderFormData } from "@/server/orders/queries";
import styles from "./orders.module.css";

const PLANS = ["prepaid", "cash_on_delivery", "credit"] as const;
type Props = { data: OrderFormData; order?: OrderCard; clientId?: string };
type Line = { key: number; productId: string; quantity: string };

export function OrderForm({ data, order, clientId = "" }: Props) {
  const t = useTranslations("orders");
  const common = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const isDraft = !order || order.status === "draft";
  const mainAddress = (id: string) => data.clients.find((client) => client.id === id)?.addresses[0];
  const { form, set, bind, send, pending, error, fieldErrors, clearErrors } = useForm({
    clientId: order?.client.id ?? clientId,
    address: order ? (order.address ?? "") : (mainAddress(clientId)?.address ?? ""),
    landmark: order ? (order.landmark ?? "") : (mainAddress(clientId)?.landmark ?? ""),
    point: order ? order.point : (mainAddress(clientId)?.point ?? null),
    paymentPlan: order?.paymentPlan ?? "prepaid",
    discountAmount: String(order?.discountAmount || ""),
    bonusSpent: String(order?.bonusSpent || ""),
    deliveryFee: String(order?.deliveryFee || ""),
    comment: order?.comment ?? "",
  });
  const [lines, setLines] = useState<Line[]>(order?.items.map((item, key) => ({ key, productId: item.productId, quantity: String(item.quantity) })) ?? [{ key: 0, productId: "", quantity: "1" }]);
  const [nextKey, setNextKey] = useState(lines.length);
  // Версия, с которой начали правку. Если заказ изменил кто-то ещё, сохранять поверх нельзя.
  const [version] = useState(order?.version);

  const client = data.clients.find((item) => item.id === form.clientId);
  // Товар мог уйти в архив, но в этом заказе он остаётся.
  const products = [
    ...data.products,
    ...(order?.items.filter((item) => !data.products.some((product) => product.id === item.productId)).map((item) => ({ ...item, id: item.productId, salePrice: item.unitPrice, nearestExpiry: null })) ?? []),
  ];
  const agreed = (productId: string) => (isDraft ? undefined : order?.items.find((item) => item.productId === productId));
  const find = (productId: string) => {
    const product = products.find((item) => item.id === productId);
    const before = agreed(productId);
    // Доступное не учитывает то, что уже обещано по этому же заказу.
    return product && { ...product, price: before?.unitPrice ?? product.salePrice, free: product.available + (before?.quantity ?? 0) };
  };

  const filled = lines.flatMap(({ productId, quantity }) => {
    const product = find(productId);
    return product ? [{ quantity: Number(quantity), unitPrice: product.price }] : [];
  });
  const terms = { discountAmount: Number(form.discountAmount), bonusSpent: Number(form.bonusSpent), deliveryFee: Number(form.deliveryFee) };
  const sums = calculate(filled, terms);
  const maxDiscount = Math.max(percentOf(sums.itemsTotal, data.limits.discountPercent), order ? keptDiscount(order, sums.itemsTotal) : 0);
  const ownBonuses = isDraft ? 0 : (order?.bonusSpent ?? 0);
  const maxBonus = Math.max(0, Math.min((client?.bonuses ?? 0) + ownBonuses, percentOf(Math.max(0, sums.itemsTotal - terms.discountAmount), data.limits.bonusPercent)));
  const money = (value: number) => common("money", { value: formatNumber(value) });
  // У заказа, чей клиент уже у другого менеджера, лимит неизвестен. Его проверит сервер.
  const own = order?.client.money;
  const credit = order ? own && { limit: own.creditLimit, used: own.debt + own.committed } : client && { limit: client.creditLimit, used: client.creditUsed };
  const creditFree = credit ? Math.max(0, credit.limit - credit.used) : 0;
  const unpaid = sums.total - (order?.received ?? 0);
  // Прежний заказ «В долг» можно сохранить без увеличения суммы, даже если лимит с тех пор уменьшили.
  const addsCredit = isDraft || order?.paymentPlan !== "credit" || sums.total > order.total;
  const isOverCredit = form.paymentPlan === "credit" && credit && addsCredit && unpaid > creditFree;

  function change(key: number, patch: Partial<Line>) {
    const index = lines.findIndex((line) => line.key === key);
    setLines(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    clearErrors(Object.keys(patch).map((field) => `items.${index}.${field}`));
  }

  function chooseClient(id: string) {
    const address = mainAddress(id);
    set({ clientId: id, address: address?.address ?? "", landmark: address?.landmark ?? "", point: address?.point ?? null, bonusSpent: "" });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { clientId: chosen, ...rest } = form;
    const body = {
      ...rest,
      ...terms,
      ...(order ? { version } : { clientId: chosen }),
      items: lines.map(({ productId, quantity }) => ({ productId, quantity: toNumber(quantity) })),
    };
    const saved = await send<{ id: string }>(order ? `/orders/${order.id}` : "/orders", order ? "PATCH" : "POST", body);
    if (!saved) return;
    toast(t(order ? "changed" : "created"));
    router.push(`/orders/${saved.id}`);
    router.refresh();
  }

  return (
    <form
      method="post"
      className={styles.form}
      onSubmit={submit}
      onKeyDown={(event) => {
        // Enter в поле с количеством не должен отправлять недописанный заказ.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
      noValidate
    >
      <div className={styles.formMain}>
        {order && order.version !== version && (
          <div className={styles.problem} role="alert">
            <p>{t("outdated")}</p>
            <a href={`/orders/${order.id}/edit`} className="button">{t("openFresh")}</a>
          </div>
        )}
        <section>
          <h2>{t("client")}</h2>
          {order ? (
            <p>{order.client.fullName}</p>
          ) : (
            <SelectField label={t("client")} {...bind("clientId")} onChange={(event) => chooseClient(event.target.value)}>
              <option value="">{t("chooseClient")}</option>
              {data.clients.map((item) => (
                <option key={item.id} value={item.id}>{[item.fullName, item.salon, formatPhone(item.phone)].filter(Boolean).join(", ")}</option>
              ))}
            </SelectField>
          )}
        </section>

        <section>
          <h2>{t("items")}</h2>
          {lines.map((line, index) => {
            const product = find(line.productId);
            const quantity = Number(line.quantity);
            const isShort = product && quantity > product.free;
            return (
              <fieldset key={line.key} className={styles.line}>
                <legend>{t("line", { number: index + 1 })}</legend>
                <SelectField
                  label={t("product")}
                  value={line.productId}
                  error={fieldErrors[`items.${index}.productId`]}
                  hint={product?.nearestExpiry ? t("nearestExpiry", { date: formatDay(product.nearestExpiry) }) : undefined}
                  onChange={(event) => change(line.key, { productId: event.target.value })}
                >
                  <option value="">{t("chooseProduct")}</option>
                  {products.map((item) => (
                    <option key={item.id} value={item.id} disabled={item.id !== line.productId && lines.some((other) => other.productId === item.id)}>
                      {t("productOption", { name: localName(locale, item), available: item.available })}
                    </option>
                  ))}
                </SelectField>
                <NumberField
                  label={t("quantityShort")}
                  value={line.quantity}
                  error={fieldErrors[`items.${index}.quantity`] ?? (isShort ? t("onlyAvailable", { value: product.free }) : undefined)}
                  onChange={(value) => change(line.key, { quantity: value })}
                />
                <p className={styles.lineSum}>
                  {product && (
                    <>
                      <strong>{money(product.price * quantity)}</strong>
                      <small>{t("perPiece", { value: formatNumber(product.price) })}</small>
                    </>
                  )}
                </p>
                <button
                  type="button"
                  className={table.icon}
                  aria-label={t("removeLine")}
                  title={t("removeLine")}
                  disabled={lines.length === 1}
                  onClick={() => {
                    setLines(lines.filter((item) => item !== line));
                    clearErrors();
                  }}
                >
                  <Trash2 size={18} aria-hidden />
                </button>
              </fieldset>
            );
          })}
          <button
            type="button"
            className="button"
            onClick={() => {
              setLines([...lines, { key: nextKey, productId: "", quantity: "1" }]);
              setNextKey(nextKey + 1);
            }}
          >
            <Plus size={18} aria-hidden /> {t("addLine")}
          </button>
        </section>

        <section>
          <h2>{t("delivery")}</h2>
          {client && client.addresses.length > 0 && (
            <div className={styles.choices}>
              {client.addresses.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={form.address === item.address}
                  onClick={() => set({ address: item.address, landmark: item.landmark ?? "", point: item.point })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
          <TextField label={t("address")} hint={isDraft ? t("addressHint") : undefined} {...bind("address")} onChange={(event) => set({ address: event.target.value, point: null })} />
          <TextField label={t("landmark")} {...bind("landmark")} />
          {/* Точка относится к прежнему адресу, поэтому при его правке она сбрасывается. */}
          <PointField value={form.point} error={fieldErrors.point} onChange={(point) => set({ point })} />
          <TextAreaField label={t("comment")} {...bind("comment")} />
        </section>
      </div>

      <aside className={styles.bill}>
        <h2>{t("payment")}</h2>
        <SelectField label={t("plan")} hint={form.paymentPlan === "credit" && !credit ? undefined : t(`planHints.${form.paymentPlan}`, { limit: formatNumber(credit?.limit ?? 0), free: formatNumber(creditFree) })} {...bind("paymentPlan")}>
          {PLANS.map((plan) => (
            <option key={plan} value={plan}>{t(`plans.${plan}`)}</option>
          ))}
        </SelectField>
        {(data.limits.discountPercent > 0 || terms.discountAmount > 0) && (
          <NumberField label={t("discount")} hint={sums.itemsTotal > 0 ? t("upTo", { value: formatNumber(maxDiscount) }) : undefined} {...bind("discountAmount")} onChange={(discountAmount) => set({ discountAmount })} />
        )}
        {(maxBonus > 0 || terms.bonusSpent > 0) && (
          <NumberField label={t("bonusSpent")} hint={t("upTo", { value: formatNumber(maxBonus) })} {...bind("bonusSpent")} onChange={(bonusSpent) => set({ bonusSpent })} />
        )}
        <NumberField label={t("deliveryFee")} {...bind("deliveryFee")} onChange={(deliveryFee) => set({ deliveryFee })} />
        <dl className={styles.sums}>
          <div><dt>{t("itemsTotal")}</dt><dd>{money(sums.itemsTotal)}</dd></div>
          {terms.discountAmount > 0 && <div><dt>{t("discountLine")}</dt><dd>−{money(terms.discountAmount)}</dd></div>}
          {terms.bonusSpent > 0 && <div><dt>{t("bonusSpent")}</dt><dd>−{money(terms.bonusSpent)}</dd></div>}
          {terms.deliveryFee > 0 && <div><dt>{t("delivery")}</dt><dd>{money(terms.deliveryFee)}</dd></div>}
          <div className={styles.grand}><dt>{t("total")}</dt><dd>{money(Math.max(0, sums.total))}</dd></div>
        </dl>
        {isOverCredit && <p className={styles.problem}>{t(isDraft ? "overCredit" : "overCreditSaved", { amount: formatNumber(unpaid), free: formatNumber(creditFree) })}</p>}
        <FormError>{error}</FormError>
        <button className="button primary" disabled={pending}>{pending ? common("saving") : t(order ? "saveChanges" : "saveDraft")}</button>
        {isDraft && <p className={styles.note}>{t("draftHint")}</p>}
      </aside>
    </form>
  );
}
