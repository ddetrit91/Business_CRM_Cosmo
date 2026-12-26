import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import styles from "@/components/page.module.css";
import { Scene } from "@/components/scene";

const TABS = [
  { name: "catalog", href: "/inventory", adminOnly: false },
  { name: "expiry", href: "/inventory/expiry", adminOnly: false },
  { name: "receipts", href: "/inventory/receipts", adminOnly: true },
  { name: "writeOffs", href: "/inventory/write-offs", adminOnly: true },
] as const;

type Props = { current: (typeof TABS)[number]["name"]; isAdmin: boolean; children?: ReactNode };

/** Заголовок раздела с вкладками. В children передаются кнопки страницы. */
export async function InventoryHeader({ current, isAdmin, children }: Props) {
  const t = await getTranslations("inventory");
  return (
    <>
      <header className={styles.header}>
        <Scene name="inventory" />
        <h1>{t("title")}</h1>
        <div className={styles.actions}>{children}</div>
      </header>
      <nav data-guide="tabs" className={styles.tabs} aria-label={t("sections")}>
        {TABS.filter((tab) => isAdmin || !tab.adminOnly).map((tab) => (
          <Link key={tab.name} href={tab.href} aria-current={tab.name === current ? "page" : undefined}>
            {t(`tabs.${tab.name}`)}
          </Link>
        ))}
      </nav>
    </>
  );
}
