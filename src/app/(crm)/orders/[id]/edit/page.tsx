import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import page from "@/components/page.module.css";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { getOrder, orderFormData } from "@/server/orders/queries";
import { requireOffice } from "@/server/page";
import { OrderForm } from "../../order-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("orders"))("editTitle") });

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOffice();
  const db = await getDb();
  const order = await getOrder(db, actor, (await params).id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  if (!order.canEdit || !["draft", "confirmed", "packing"].includes(order.status)) redirect(`/orders/${order.id}`);
  const [t, data] = await Promise.all([getTranslations("orders"), orderFormData(db, actor)]);
  return (
    <>
      <header className={page.heading}>
        <Link href={`/orders/${order.id}`} className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {order.number}
        </Link>
        <h1>{t("editTitle")}</h1>
        {order.status !== "draft" && <p>{t("editHint")}</p>}
      </header>
      <OrderForm data={data} order={order} />
    </>
  );
}
