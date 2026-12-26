import { Tabs } from "@/components/tabs";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { formatNumber } from "@/components/format";
import page from "@/components/page.module.css";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { financeSummary } from "@/server/finance/service";
import styles from "./finance.module.css";
import { Scene } from "@/components/scene";

const TABS = [
  { name: "transactions", href: "/finance" },
  { name: "debts", href: "/finance/debts" },
  { name: "cash", href: "/finance/cash" },
] as const;

/** Итоги и вкладки. Каждая сумма ведёт к записям, из которых она сложилась. */
export async function FinanceHeader({ actor, current, children }: { actor: Actor; current: (typeof TABS)[number]["name"]; children?: ReactNode }) {
  const [t, summary] = await Promise.all([getTranslations(), getDb().then((db) => financeSummary(db, actor))]);
  const totals = [
    { key: "expected", value: summary.expected + summary.withCourier, href: "/orders?state=unpaid" },
    { key: "debt", value: summary.debt, href: "/finance/debts" },
    { key: "overdue", value: summary.overdue, href: "/finance/debts?state=overdue" },
    { key: "toRefund", value: summary.toRefund, href: "/finance/debts?state=refund" },
    { key: "courierCash", value: summary.courierCash, href: "/finance/cash" },
  ] as const;
  return (
    <>
      <header className={page.header}>
        <Scene name="finance" />
        <h1>{t("finance.title")}</h1>
        {children}
      </header>
      <ul data-guide="totals" className={styles.totals}>
        {totals.map(({ key, value, href }) => (
          <li key={key}>
            <Link href={href} className={value > 0 && (key === "overdue" || key === "toRefund") ? styles.alert : undefined}>
              <span>{t(`finance.totals.${key}`)}</span>
              <strong>{formatNumber(value)}</strong>
            </Link>
          </li>
        ))}
      </ul>
      <Tabs label={t("finance.sections")} current={current}>
        {TABS.map((tab) => (
          <Link key={tab.name} href={tab.href} aria-current={tab.name === current ? "page" : undefined}>
            {t(`finance.tabs.${tab.name}`)}
          </Link>
        ))}
      </Tabs>
    </>
  );
}
