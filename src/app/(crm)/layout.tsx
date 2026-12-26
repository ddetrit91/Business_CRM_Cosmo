import { Plus } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { AssistantWidget } from "@/components/assistant/widget";
import { Bell } from "@/components/bell";
import { Guide } from "@/components/guide/guide";
import { GlobalSearch } from "@/components/global-search";
import { Logo } from "@/components/logo";
import { LogoutButton } from "@/components/logout-button";
import { MapTiles } from "@/components/map/tiles";
import { Nav } from "@/components/nav";
import styles from "@/components/shell.module.css";
import { ToastProvider } from "@/components/toast";
import { UserCard, UserLink } from "@/components/user-card";
import { currentMenu } from "@/i18n/design";
import { isAssistantEnabled } from "@/server/assistant/gemini";
import { getDb } from "@/server/db/client";
import { isCourier } from "@/server/deliveries/access";
import { unreadCount } from "@/server/notifications/service";
import { requireActor } from "@/server/page";

/** По умолчанию — открытые карты OpenStreetMap. `off` выключает карту совсем. */
function mapTilesUrl() {
  const url = process.env.MAP_TILES_URL?.trim() || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  return url === "off" ? "" : url;
}

export default async function CrmLayout({ children }: { children: ReactNode }) {
  const actor = await requireActor();
  const [t, orders, unread, menu] = await Promise.all([
    getTranslations("common"),
    getTranslations("orders"),
    unreadCount(await getDb(), actor),
    currentMenu(),
  ]);
  const hasAssistant = !isCourier(actor) && isAssistantEnabled();
  const user = { name: actor.fullName, position: actor.position };
  return (
    <div className={styles.shell}>
      <div className={styles.side}>
        <p className={styles.brand}>
          <Logo size={28} /> <span>{t("appName")}</span>
        </p>
        {menu === "classic" && <UserLink {...user} className={styles.account} />}
        {!isCourier(actor) && (
          <div className={styles.quick}>
            <Link href="/orders/new" data-guide="create" className={styles.create}>
              <Plus size={20} aria-hidden /> {orders("add")}
            </Link>
            <GlobalSearch />
          </div>
        )}
        <Bell unread={unread} />
        <Nav access={actor.role === "admin" ? "admin" : (actor.jobType ?? "manager")} />
        {menu === "floating" ? (
          <UserCard {...user} />
        ) : (
          <div className={styles.person}>
            <LogoutButton className={styles.logout} />
          </div>
        )}
      </div>
      <main className={styles.content}>
        <ToastProvider>
          <MapTiles url={mapTilesUrl()}>{children}</MapTiles>
        </ToastProvider>
      </main>
      {hasAssistant && <AssistantWidget isAdmin={actor.role === "admin"} />}
      <Guide isBesideAssistant={hasAssistant} />
    </div>
  );
}
