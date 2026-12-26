import { ArrowLeft, Phone, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { CalendarButton } from "@/components/calendar-button";
import { ActionButton } from "@/components/action-button";
import { formatDateTime, formatDay, formatNumber, formatPhone, localName } from "@/components/format";
import { LOCALE_NAMES } from "@/components/locale-names";
import page from "@/components/page.module.css";
import table from "@/components/table.module.css";
import { toLocale } from "@/i18n/config";
import { clientBonuses } from "@/server/bonuses/service";
import { calendarDraft } from "@/server/calendar/service";
import { getClient, listOwners } from "@/server/clients/service";
import { clientStats } from "@/server/clients/stats";
import { today } from "@/server/dates";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { clientCommitted, clientDebt, clientExpected } from "@/server/finance/ledger";
import { clientOrders } from "@/server/orders/queries";
import { requireOffice } from "@/server/page";
import { OrderTable } from "../../orders/order-table";
import { ClientButton } from "../client-button";
import styles from "../clients.module.css";
import { Bonuses } from "./bonuses";
import { TransferButton } from "./transfer-button";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("clients"))("columns.client") });

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOffice();
  const db = await getDb();
  const client = await getClient(db, actor, (await params).id).catch((error: unknown) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const [t, owners, orders, bonuses, debt, committed, expected, stats, calendar] = await Promise.all([
    getTranslations(),
    actor.role === "admin" ? listOwners(db, actor) : null,
    clientOrders(db, actor, client.id, { q: "", state: "all", owner: undefined, page: 1 }),
    clientBonuses(db, actor, client.id),
    clientDebt(db, client.id),
    clientCommitted(db, client.id),
    clientExpected(db, client.id),
    clientStats(db, client.id),
    client.status === "active" ? calendarDraft(db, { kind: "client", id: client.id }, { day: client.nextContactOn }) : null,
  ]);
  const locale = toLocale(await getLocale());
  const isArchived = client.status === "archived";
  const isDue = !isArchived && client.nextContactOn !== null && client.nextContactOn <= today();

  const phone = (value: string) => <a href={`tel:${value}`}>{formatPhone(value)}</a>;
  const contacts = [
    ["phone", phone(client.phone)],
    ["extraPhone", client.extraPhone && phone(client.extraPhone)],
    ["messenger", client.messenger],
    ["salon", client.salon],
    ["specialization", client.specialization],
    ["language", LOCALE_NAMES[toLocale(client.language)]],
  ] as const;

  return (
    <>
      <header className={page.heading}>
        <Link href="/clients" className={page.back}>
          <ArrowLeft size={18} aria-hidden /> {t("clients.title")}
        </Link>
        <div className={page.header}>
          <h1>{client.fullName}</h1>
          <div className={page.actions}>
            {!isArchived && (
              <Link href={`/orders/new?client=${client.id}`} className="button primary">
                <Plus size={18} aria-hidden /> {t("clients.newOrder")}
              </Link>
            )}
            <a href={`tel:${client.phone}`} className="button">
              <Phone size={18} aria-hidden /> {t("clients.call")}
            </a>
            <ClientButton client={client} owners={owners} currentId={actor.id} />
            <ActionButton
              path={`/clients/${client.id}`}
              body={{ status: isArchived ? "active" : "archived" }}
              done={t(isArchived ? "clients.restored" : "clients.archived")}
            >
              {t(isArchived ? "common.restore" : "common.archive")}
            </ActionButton>
          </div>
        </div>
        <p>
          {t("clients.since", { date: formatDay(client.createdAt) })}{" "}
          {isArchived && <span className={table.quiet}>{t("common.inArchive")}</span>}
          {stats.isInactive && <span className={table.warn}>{t("clients.inactive")}</span>}
        </p>
      </header>

      <section className={page.section}>
        <h2>{t("clients.orders")}</h2>
        {orders.items.length === 0 ? <p className={page.muted}>{t("clients.noOrders")}</p> : <OrderTable items={orders.items} showClient={false} />}
        {orders.pages > 1 && <p className={page.muted}>{t("clients.allOrders", { count: orders.items.length })}</p>}
      </section>

      <div className={styles.columns}>
        <div>
          <section className={page.section}>
            <h2>{t("clients.contacts")}</h2>
            <dl className={styles.facts}>
              {contacts.map(
                ([field, value]) =>
                  value && (
                    <div key={field}>
                      <dt>{t(`clients.fields.${field}`)}</dt>
                      <dd>{value}</dd>
                    </div>
                  ),
              )}
            </dl>
          </section>
          <section className={page.section}>
            <h2>{t("clients.addresses")}</h2>
            {client.addresses.length === 0 && <p className={page.muted}>{t("clients.noAddresses")}</p>}
            <ul className={styles.addresses}>
              {client.addresses.map((item) => (
                <li key={item.id} className={item.isMain ? styles.main : undefined}>
                  <strong>{item.label}</strong>
                  <p>{item.address}</p>
                  {item.landmark && <small>{item.landmark}</small>}
                </li>
              ))}
            </ul>
          </section>
          <section className={page.section}>
            <h2>{t("clients.fields.notes")}</h2>
            <p className={client.notes ? styles.notes : page.muted}>{client.notes ?? t("clients.noNotes")}</p>
          </section>
        </div>
        <div>
          <section data-guide="work" className={page.section}>
            <h2>{t("clients.work")}</h2>
            <dl className={styles.facts}>
              <div>
                <dt>{t("clients.fields.owner")}</dt>
                <dd className={styles.owner}>
                  {client.ownerName}
                  {owners && <TransferButton clientId={client.id} owners={owners.filter((owner) => owner.id !== client.ownerId)} />}
                </dd>
              </div>
              <div>
                <dt>{t("clients.fields.nextContactOn")}</dt>
                <dd>
                  {client.nextContactOn ? <span className={isDue ? table.warn : undefined}>{formatDay(client.nextContactOn)}</span> : t("clients.notPlanned")}
                  {calendar && <CalendarButton key={JSON.stringify(calendar)} draft={calendar} title={t("calendar.clientEvent")} />}
                </dd>
              </div>
              {stats.orders > 0 && (
                <>
                  <div>
                    <dt>{t("clients.purchases")}</dt>
                    <dd>
                      {t("common.money", { value: formatNumber(stats.purchases) })}
                      <small className={styles.block}>{t("clients.purchasesOf", { count: stats.orders, average: formatNumber(stats.averageOrder) })}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{t("clients.columns.lastPurchase")}</dt>
                    <dd>{stats.lastPurchaseAt && formatDay(stats.lastPurchaseAt)}</dd>
                  </div>
                </>
              )}
              {stats.favourites.length > 0 && (
                <div>
                  <dt>{t("clients.favourites")}</dt>
                  <dd>
                    {stats.favourites.map((item) => (
                      <Link key={item.productId} href={`/inventory/${item.productId}`} className={styles.favourite}>
                        {localName(locale, item)} <small>{t("common.pieces", { value: formatNumber(item.quantity) })}</small>
                      </Link>
                    ))}
                  </dd>
                </div>
              )}
              <div>
                <dt>{t("clients.expected")}</dt>
                <dd>{t("common.money", { value: formatNumber(expected) })}</dd>
              </div>
              <div>
                <dt>{t("clients.debt")}</dt>
                <dd>{t("clients.debtOf", { debt: formatNumber(debt), limit: formatNumber(client.creditLimit) })}</dd>
              </div>
              {client.creditLimit > 0 && (
                <div>
                  <dt>{t("clients.creditFree")}</dt>
                  <dd>
                    {t("common.money", { value: formatNumber(Math.max(0, client.creditLimit - debt - committed)) })}
                    {committed > 0 && <small className={styles.block}>{t("clients.committed", { value: formatNumber(committed) })}</small>}
                  </dd>
                </div>
              )}
            </dl>
          </section>
          <Bonuses clientId={client.id} bonuses={bonuses} isAdmin={actor.role === "admin"} />
          <section className={page.section}>
            <h2>{t("clients.ownerHistory")}</h2>
            <ol className={styles.history}>
              {client.assignments.map((item) => (
                <li key={item.id}>
                  {item.fromName ? t("clients.reassigned", { from: item.fromName, to: item.toName }) : t("clients.assigned", { name: item.toName })}
                  <small>
                    {formatDateTime(item.createdAt)}. {t("clients.by", { name: item.actorName })}
                  </small>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}
