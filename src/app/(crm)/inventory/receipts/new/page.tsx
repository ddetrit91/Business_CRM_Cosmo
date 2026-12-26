import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import page from "@/components/page.module.css";
import { listActiveProducts } from "@/server/catalog/service";
import { today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { requireAdmin } from "@/server/page";
import { getSettings } from "@/server/settings/service";
import { ReceiptForm } from "./receipt-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("inventory"))("receiptTitle") });

export default async function NewReceiptPage() {
  const actor = await requireAdmin();
  const db = await getDb();
  const [t, products, { expiryTracking }] = await Promise.all([getTranslations("inventory"), listActiveProducts(db, actor), getSettings(db)]);
  return (
    <>
      <header className={page.heading}>
        <Link href="/inventory/receipts" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("tabs.receipts")}
        </Link>
        <h1>{t("receiptTitle")}</h1>
        <p>{t("receiptIntro")}</p>
      </header>
      <ReceiptForm products={products} expiryTracking={expiryTracking} today={today()} />
    </>
  );
}
