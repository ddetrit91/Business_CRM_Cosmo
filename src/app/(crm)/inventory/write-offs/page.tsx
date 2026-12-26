import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { Empty } from "@/components/scene";
import table from "@/components/table.module.css";
import { getDb } from "@/server/db/client";
import { requireAdmin } from "@/server/page";
import { listWriteOffs, movementFilter } from "@/server/stock/service";
import { MovementList } from "../movement-list";
import { InventoryHeader } from "../tabs";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("inventory"))("tabs.writeOffs") });

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function WriteOffsPage({ searchParams }: Props) {
  const actor = await requireAdmin();
  const [t, list] = await Promise.all([
    getTranslations("inventory"),
    listWriteOffs(await getDb(), actor, movementFilter.parse(await searchParams)),
  ]);
  return (
    <>
      <InventoryHeader current="writeOffs" isAdmin />
      <p className={page.muted}>{t("writeOffsIntro")}</p>
      {list.items.length === 0 ? <Empty scene="inventory">{t("writeOffsEmpty")}</Empty> : <MovementList items={list.items} />}
      <Pager path="/inventory/write-offs" page={list.page} pages={list.pages} byTime />
    </>
  );
}
