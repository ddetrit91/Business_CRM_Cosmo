"use client";

import { Tags } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { TextField } from "@/components/fields";
import { localName } from "@/components/format";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import styles from "./inventory.module.css";

export type Category = { id: string; nameRu: string; nameUz: string };

export function CategoriesButton({ categories }: { categories: Category[] }) {
  const t = useTranslations("inventory");
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className="button" onClick={() => setIsOpen(true)}>
        <Tags size={18} aria-hidden /> {t("categories")}
      </button>
      {isOpen && <CategoriesDrawer categories={categories} onClose={() => setIsOpen(false)} />}
    </>
  );
}

/** Одна форма: выбранная категория переименовывается, без выбора создаётся новая. */
function CategoriesDrawer({ categories, onClose }: { categories: Category[]; onClose: () => void }) {
  const locale = useLocale();
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Category | null>(null);
  const { form, set, bind, send, pending, error } = useForm({ nameRu: "", nameUz: "" });

  function choose(category: Category | null) {
    setSelected(category);
    set({ nameRu: category?.nameRu ?? "", nameUz: category?.nameUz ?? "" });
  }

  async function submit() {
    const saved = await send<Category>(selected ? `/categories/${selected.id}` : "/categories", selected ? "PATCH" : "POST", form);
    if (!saved) return false;
    toast(common("saved"));
    router.refresh();
    return true;
  }

  return (
    <Drawer
      title={t("categories")}
      submitLabel={selected ? common("save") : t("addCategory")}
      pending={pending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className={styles.choices}>
        <button type="button" aria-pressed={!selected} onClick={() => choose(null)}>{t("newCategory")}</button>
        {categories.map((category) => (
          <button key={category.id} type="button" aria-pressed={selected?.id === category.id} onClick={() => choose(category)}>
            {localName(locale, category)}
          </button>
        ))}
      </div>
      <TextField label={t("fields.nameRu")} {...bind("nameRu")} />
      <TextField label={t("fields.nameUz")} {...bind("nameUz")} />
    </Drawer>
  );
}
