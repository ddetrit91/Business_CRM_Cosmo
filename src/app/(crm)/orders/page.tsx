import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ListFilters } from "@/components/list-filters";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { RangeChip } from "@/components/range-chip";
import { Empty, Scene } from "@/components/scene";
import table from "@/components/table.module.css";
import { listOwners } from "@/server/clients/service";
import { getDb } from "@/server/db/client";
import { listOrders, orderFilter } from "@/server/orders/queries";
import { requireOffice } from "@/server/page";
import { OrderTable } from "./order-table";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("orders"))("title") });

const STATES = ["active", "unpaid", "debt", "overdue", "draft", "confirmed", "packing", "shipping", "delivered", "cancelled", "all"] as const;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function OrdersPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const params = await searchParams;
  const db = await getDb();
  const [t, list, owners] = await Promise.all([
    getTranslations(),
    listOrders(db, actor, orderFilter.parse(params)),
    actor.role === "admin" ? listOwners(db, actor) : null,
  ]);
  const isFiltered = Boolean(params.q || params.owner || params.state || params.from);
  return (
    <>
      <header className={page.header}>
        <Scene name="orders" />
        <h1>{t("orders.title")}</h1>
        <Link href="/orders/new" className="button primary">
          <Plus size={18} aria-hidden /> {t("orders.add")}
        </Link>
      </header>
      <ListFilters
        search={t("orders.search")}
        selects={[
          { name: "state", label: t("orders.show"), fallback: "active", options: STATES.map((value) => ({ value, label: t(`orders.states.${value}`) })) },
          ...(owners
            ? [{ name: "owner", label: t("clients.owner"), fallback: "", options: [{ value: "", label: t("common.all") }, ...owners.map((owner) => ({ value: owner.id, label: owner.fullName }))] }]
            : []),
        ]}
      />
      <RangeChip path="/orders" params={params} />
      {list.items.length === 0 ? (
        <Empty scene={isFiltered ? "nothing" : "orders"}>{t(isFiltered ? "orders.empty" : "orders.emptyList")}</Empty>
      ) : (
        <OrderTable items={list.items} showOwner={actor.role === "admin"} />
      )}
      <Pager path="/orders" page={list.page} pages={list.pages} params={params} />
    </>
  );
}
