"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { FormError, NumberField, SelectField, TextField, toNumber } from "@/components/fields";
import { formatNumber, localName } from "@/components/format";
import table from "@/components/table.module.css";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import styles from "../../inventory.module.css";

type Product = { id: string; sku: string; nameRu: string; nameUz: string; tracksExpiry: boolean };
type Props = { products: Product[]; expiryTracking: boolean; today: string };

const emptyLine = (key: number) => ({ key, productId: "", quantity: "", unitCost: "", expiresOn: "", lotNumber: "" });
type Line = ReturnType<typeof emptyLine>;

export function ReceiptForm({ products, expiryTracking, today }: Props) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { form, bind, send, pending, error, fieldErrors, clearErrors } = useForm({ receivedOn: today, comment: "" });
  const [lines, setLines] = useState<Line[]>([emptyLine(0)]);
  const [nextKey, setNextKey] = useState(1);

  function change(key: number, patch: Partial<Line>) {
    const index = lines.findIndex((line) => line.key === key);
    setLines(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    clearErrors(Object.keys(patch).map((field) => `items.${index}.${field}`));
  }
  const quantity = lines.reduce((sum, line) => sum + Number(line.quantity), 0);
  const total = lines.reduce((sum, line) => sum + Number(line.quantity) * Number(line.unitCost), 0);

  function remove(line: Line) {
    setLines(lines.filter((item) => item !== line));
    clearErrors();
  }

  /** Поступление нельзя отменить, поэтому Enter в поле его не проводит. */
  function keepOpen(event: KeyboardEvent) {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const items = lines.map(({ key: _, ...line }) => ({ ...line, quantity: toNumber(line.quantity), unitCost: toNumber(line.unitCost) }));
    const saved = await send<{ number: string }>("/stock/receipts", "POST", { ...form, items });
    if (!saved) return;
    toast(t("receiptDone", { number: saved.number }));
    router.push("/inventory/receipts");
    router.refresh();
  }

  return (
    <form method="post" className={styles.receiptForm} onSubmit={submit} onKeyDown={keepOpen} noValidate>
      <FormError>{error}</FormError>
      <div className={styles.receiptHead}>
        <TextField label={t("receivedOn")} type="date" max={today} {...bind("receivedOn")} />
        <TextField label={t("comment")} {...bind("comment")} />
      </div>
      <div data-guide="lines" className={styles.lines}>
        {lines.map((line, index) => {
          const needsExpiry = expiryTracking && products.find((product) => product.id === line.productId)?.tracksExpiry !== false;
          const errorOf = (field: string) => fieldErrors[`items.${index}.${field}`];
          return (
            <fieldset key={line.key} className={styles.line}>
              <legend>{t("line", { number: index + 1 })}</legend>
              <SelectField label={t("product")} value={line.productId} error={errorOf("productId")} onChange={(event) => change(line.key, { productId: event.target.value })}>
                <option value="">{t("chooseProduct")}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>{localName(locale, product)} ({product.sku})</option>
                ))}
              </SelectField>
              <NumberField label={t("quantity")} value={line.quantity} error={errorOf("quantity")} onChange={(value) => change(line.key, { quantity: value })} />
              <NumberField label={t("unitCost")} value={line.unitCost} error={errorOf("unitCost")} onChange={(value) => change(line.key, { unitCost: value })} />
              {expiryTracking && (
                <TextField
                  label={t("expiresOn")}
                  type="date"
                  min={today}
                  value={needsExpiry ? line.expiresOn : ""}
                  disabled={!needsExpiry}
                  error={errorOf("expiresOn")}
                  onChange={(event) => change(line.key, { expiresOn: event.target.value })}
                />
              )}
              <TextField label={t("lotNumber")} value={line.lotNumber} error={errorOf("lotNumber")} onChange={(event) => change(line.key, { lotNumber: event.target.value })} />
              {lines.length > 1 && (
                <button type="button" className={`${table.icon} ${styles.remove}`} aria-label={t("removeLine")} title={t("removeLine")} onClick={() => remove(line)}>
                  <Trash2 size={18} aria-hidden />
                </button>
              )}
            </fieldset>
          );
        })}
        <div>
          <button
            type="button"
            className="button"
            onClick={() => {
              setLines([...lines, emptyLine(nextKey)]);
              setNextKey(nextKey + 1);
            }}
          >
            <Plus size={18} aria-hidden /> {t("addLine")}
          </button>
        </div>
      </div>
      <div className={styles.total}>
        <p>{t("receiptTotal", { quantity: formatNumber(quantity), total: formatNumber(total) })}</p>
        <button className="button primary" disabled={pending}>{pending ? common("saving") : t("receiptSubmit")}</button>
      </div>
    </form>
  );
}
