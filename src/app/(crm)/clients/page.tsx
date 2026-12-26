import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatDay, formatPhone } from "@/components/format";
import { ListFilters } from "@/components/list-filters";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { RangeChip } from "@/components/range-chip";
import { Empty, Scene } from "@/components/scene";
import table from "@/components/table.module.css";
import { clientFilter, listClients, listOwners } from "@/server/clients/service";
import { today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { requireOffice } from "@/server/page";
import { ClientButton } from "./client-button";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("clients"))("title") });

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ClientsPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const isAdmin = actor.role === "admin";
  const params = await searchParams;
  const db = await getDb();
  const [t, list, owners] = await Promise.all([
    getTranslations(),
    listClients(db, actor, clientFilter.parse(params)),
    isAdmin ? listOwners(db, actor) : null,
  ]);
  const isInactive = params.state === "inactive";
  const isFiltered = Boolean(params.q || params.owner || params.state || params.from);

  return (
    <>
      <header className={page.header}>
        <Scene name="clients" />
        <h1>{t("clients.title")}</h1>
        <ClientButton owners={owners} currentId={actor.id} />
      </header>
      <ListFilters
        search={t("clients.search")}
        selects={[
          {
            name: "state",
            label: t("clients.state"),
            fallback: "active",
            options: (["active", "contact", "inactive", "archived", "all"] as const).map((value) => ({ value, label: t(`clients.states.${value}`) })),
          },
          ...(owners
            ? [
                {
                  name: "owner",
                  label: t("clients.owner"),
                  fallback: "",
                  options: [{ value: "", label: t("common.all") }, ...owners.map((owner) => ({ value: owner.id, label: owner.fullName }))],
                },
              ]
            : []),
        ]}
      />
      <RangeChip path="/clients" params={params} />
      {list.items.length === 0 ? (
        <Empty scene={isFiltered ? "nothing" : "clients"}>{t(isFiltered ? "clients.empty" : "clients.emptyList")}</Empty>
      ) : (
        <table className={table.table}>
          <thead>
            <tr>
              <th scope="col">{t("clients.columns.client")}</th>
              <th scope="col">{t("clients.columns.phone")}</th>
              <th scope="col">{t("clients.columns.specialization")}</th>
              {isAdmin && <th scope="col">{t("clients.columns.owner")}</th>}
              {isInactive && <th scope="col">{t("clients.columns.lastPurchase")}</th>}
              <th scope="col">{t("clients.columns.nextContact")}</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((client) => (
              <tr key={client.id}>
                <th scope="row">
                  <Link href={`/clients/${client.id}`}>{client.fullName}</Link>
                  {client.salon && <small>{client.salon}</small>}
                </th>
                <td data-label={t("clients.columns.phone")} className={table.number}>
                  <a href={`tel:${client.phone}`}>{formatPhone(client.phone)}</a>
                </td>
                <td data-label={t("clients.columns.specialization")}>{client.specialization ?? "—"}</td>
                {isAdmin && <td data-label={t("clients.columns.owner")}>{client.ownerName}</td>}
                {isInactive && (
                  <td data-label={t("clients.columns.lastPurchase")} className={table.number}>{client.lastPurchaseAt ? formatDay(client.lastPurchaseAt) : t("clients.neverBought")}</td>
                )}
                <td data-label={t("clients.columns.nextContact")} className={table.number}>
                  {client.nextContactOn ? (
                    <span className={client.nextContactOn <= today() && client.status === "active" ? table.warn : undefined}>{formatDay(client.nextContactOn)}</span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager path="/clients" page={list.page} pages={list.pages} params={params} />
    </>
  );
}
