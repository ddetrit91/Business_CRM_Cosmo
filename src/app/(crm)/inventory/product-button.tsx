"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { CheckField, NumberField, SelectField, TextAreaField, TextField, toNumber } from "@/components/fields";
import { localName } from "@/components/format";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import type { ProductView } from "@/server/catalog/service";
import type { Category } from "./categories-button";

type EditableProduct = Pick<ProductView, "id" | "sku" | "nameRu" | "nameUz" | "description" | "categoryId" | "salePrice" | "minStock" | "tracksExpiry">;
type Props = { product?: EditableProduct; categories: Category[] };

export function ProductButton({ product, categories }: Props) {
  const t = useTranslations();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className="button" onClick={() => setIsOpen(true)}>
        {product ? <Pencil size={18} aria-hidden /> : <Plus size={18} aria-hidden />} {t(product ? "common.edit" : "inventory.add")}
      </button>
      {isOpen && <ProductDrawer product={product} categories={categories} onClose={() => setIsOpen(false)} />}
    </>
  );
}

function ProductDrawer({ product, categories, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { form, set, bind, send, pending, error } = useForm({
    sku: product?.sku ?? "",
    nameRu: product?.nameRu ?? "",
    nameUz: product?.nameUz ?? "",
    description: product?.description ?? "",
    categoryId: product?.categoryId ?? "",
    salePrice: product ? String(product.salePrice) : "",
    minStock: product ? String(product.minStock) : "",
    tracksExpiry: product?.tracksExpiry ?? true,
  });

  async function submit() {
    const body = { ...form, salePrice: toNumber(form.salePrice), minStock: toNumber(form.minStock) };
    const saved = await send<{ id: string }>(product ? `/products/${product.id}` : "/products", product ? "PATCH" : "POST", body);
    if (!saved) return false;
    toast(product ? common("saved") : t("created"));
    if (product) router.refresh();
    else router.push(`/inventory/${saved.id}`);
    return true;
  }

  return (
    <Drawer
      title={t(product ? "editTitle" : "addTitle")}
      submitLabel={product ? common("save") : t("add")}
      pending={pending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label={t("fields.nameRu")} autoFocus {...bind("nameRu")} />
      <TextField label={t("fields.nameUz")} {...bind("nameUz")} />
      <TextField label={t("fields.sku")} hint={t("skuHint")} autoCapitalize="characters" spellCheck={false} {...bind("sku")} />
      <SelectField label={t("category")} {...bind("categoryId")}>
        <option value="">{t("chooseCategory")}</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>{localName(locale, category)}</option>
        ))}
      </SelectField>
      <NumberField label={t("fields.salePrice")} {...bind("salePrice")} onChange={(salePrice) => set({ salePrice })} />
      <NumberField label={t("fields.minStock")} hint={t("minStockHint")} {...bind("minStock")} onChange={(minStock) => set({ minStock })} />
      <CheckField label={t("fields.tracksExpiry")} hint={t("tracksExpiryHint")} checked={form.tracksExpiry} onChange={(tracksExpiry) => set({ tracksExpiry })} />
      <TextAreaField label={t("fields.description")} {...bind("description")} />
    </Drawer>
  );
}
