import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import page from "@/components/page.module.css";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { orderFormData } from "@/server/orders/queries";
import { requireOffice } from "@/server/page";
import { OrderForm } from "../order-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("orders"))("newTitle") });

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const actor = await requireOffice();
  const [t, data, { client }] = await Promise.all([getTranslations("orders"), orderFormData(await getDb(), actor), searchParams]);
  return (
    <>
      <header className={page.heading}>
        <Link href="/orders" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("title")}
        </Link>
        <h1>{t("newTitle")}</h1>
      </header>
      {data.clients.length === 0 ? (
        <p className={table.empty}>
          {t("noClients")} <Link href="/clients">{t("toClients")}</Link>
        </p>
      ) : (
        <OrderForm data={data} clientId={data.clients.some((item) => item.id === client) ? client : undefined} />
      )}
    </>
  );
}
