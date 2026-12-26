import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDateTime, formatDay, formatNumber, localName } from "@/components/format";
import { ListFilters } from "@/components/list-filters";
import page from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { Empty, Scene } from "@/components/scene";
import table from "@/components/table.module.css";
import { toLocale } from "@/i18n/config";
import { getDb } from "@/server/db/client";
import { listNotifications, notificationFilter, type NotificationRow, type NotificationType } from "@/server/notifications/service";
import { requireActor } from "@/server/page";
import { NoticeLink, ReadAllButton } from "./notice-link";
import styles from "./notifications.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("notifications"))("title") });

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function NotificationsPage({ searchParams }: Props) {
  const actor = await requireActor();
  const params = await searchParams;
  const filter = notificationFilter.parse(params);
  const [t, locale, list] = await Promise.all([getTranslations("notifications"), getLocale().then(toLocale), listNotifications(await getDb(), actor, filter)]);

  /** В базе лежат данные, а текст собирается на языке того, кто смотрит. */
  function text({ type, params: data }: NotificationRow) {
    const values = Object.entries(data).map(([key, value]) => {
      if (key === "product") return [key, localName(locale, value as { nameRu: string; nameUz: string })];
      if (key === "day" && typeof value === "string") return [key, formatDay(value)];
      return [key, typeof value === "number" ? formatNumber(value) : String(value)];
    });
    return t(`types.${type as NotificationType}` as "types.stock_out", Object.fromEntries(values));
  }

  return (
    <>
      <header className={page.header}>
        <Scene name="notifications" />
        <h1>{t("title")}</h1>
        {list.unread > 0 && list.items[0] && list.page === 1 && <ReadAllButton upTo={list.items[0].id} />}
      </header>
      <ListFilters selects={[{ name: "state", label: t("show"), fallback: "all", options: (["all", "unread"] as const).map((value) => ({ value, label: t(`states.${value}`) })) }]} />
      {list.items.length === 0 ? (
        <Empty scene="notifications">{t(`empty.${filter.state}`)}</Empty>
      ) : (
        <ul className={styles.list}>
          {list.items.map((item) => (
            <li key={item.id} data-new={item.readAt === null}>
              <NoticeLink id={item.id} href={item.href} isNew={item.readAt === null}>
                <span>
                  {item.readAt === null && <span className={table.hidden}>{t("isNew")}. </span>}
                  {text(item)}
                </span>
                <time dateTime={item.createdAt.toISOString()}>{formatDateTime(item.createdAt)}</time>
              </NoticeLink>
            </li>
          ))}
        </ul>
      )}
      <Pager path="/notifications" page={list.page} pages={list.pages} params={params} byTime />
      <p className={page.muted}>{t("keep")}</p>
    </>
  );
}
