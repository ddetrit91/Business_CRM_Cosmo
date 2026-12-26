"use client";

import { ChartColumn, MessageCircleQuestion, ClipboardList, Contact, Ellipsis, FlaskConical, House, ScrollText, Settings, Truck, Undo2, UserRound, UsersRound, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { Access } from "@/server/employees/service";
import styles from "./shell.module.css";

const OFFICE: Access[] = ["admin", "manager"];

const GROUPS = [
  {
    title: "work",
    links: [
      { href: "/", label: "home", short: "homeShort", icon: House, access: OFFICE },
      { href: "/orders", label: "orders", short: "ordersShort", icon: ClipboardList, access: OFFICE },
      { href: "/clients", label: "clients", short: "clientsShort", icon: Contact, access: OFFICE },
      { href: "/deliveries", label: "deliveries", short: "deliveriesShort", icon: Truck, access: OFFICE },
      { href: "/courier", label: "deliveries", short: "deliveries", icon: Truck, access: ["courier"] },
      { href: "/profile", label: "profile", short: "profile", icon: UserRound, access: ["courier"] },
    ],
  },
  {
    title: "goods",
    links: [
      { href: "/returns", label: "returns", short: "returns", icon: Undo2, access: OFFICE },
      { href: "/inventory", label: "inventory", short: "inventory", icon: FlaskConical, access: OFFICE },
      { href: "/finance", label: "finance", short: "finance", icon: Wallet, access: ["admin"] },
    ],
  },
  {
    title: "analysis",
    links: [
      { href: "/analytics", label: "analytics", short: "analytics", icon: ChartColumn, access: OFFICE },
      { href: "/assistant", label: "assistant", short: "assistant", icon: MessageCircleQuestion, access: OFFICE },
    ],
  },
  {
    title: "manage",
    links: [
      { href: "/employees", label: "employees", short: "employees", icon: UsersRound, access: ["admin"] },
      { href: "/settings", label: "settings", short: "settings", icon: Settings, access: ["admin"] },
      { href: "/audit", label: "audit", short: "auditShort", icon: ScrollText, access: ["admin"] },
    ],
  },
  { title: null, links: [{ href: "/profile", label: "profile", short: "profile", icon: UserRound, access: OFFICE }] },
] as const;

/** Скрывает лишнее для удобства. Сам доступ проверяют страницы и API. */
export function Nav({ access }: { access: Access }) {
  const t = useTranslations("nav");
  const common = useTranslations("common");
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);

  // На невысоком экране меню прокручивается: открытый раздел не должен остаться за краем.
  useEffect(() => {
    nav.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  const isCurrent = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

  const group = ({ title, links }: (typeof GROUPS)[number]) => {
    const visible = links.filter((link) => (link.access as readonly Access[]).includes(access));
    if (visible.length === 0) return null;
    return (
      <div key={title} className={styles.group} data-group={title ?? "own"}>
        {title && access !== "courier" && <p>{t(title)}</p>}
        {visible.map(({ href, label, short, icon: Icon }) => (
          <Link key={href} href={href} aria-current={isCurrent(href) ? "page" : undefined} onClick={() => setIsOpen(false)}>
            <Icon size={20} aria-hidden />
            <span className={styles.fullLabel}>{t(label)}</span>
            <span className={styles.shortLabel}>{t(short)}</span>
          </Link>
        ))}
      </div>
    );
  };

  const [main, ...rest] = GROUPS;
  return (
    <nav ref={nav} data-guide="menu" aria-label={t("label")} className={styles.nav}>
      {group(main)}
      {/* На телефоне в нижней панели помещается только ежедневная работа. Остальное открывает кнопка «Ещё». */}
      {access !== "courier" && (
        <>
          <div className={styles.extra} data-open={isOpen}>{rest.map(group)}</div>
          <button type="button" className={styles.more} aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
            <Ellipsis size={20} aria-hidden /> {common("more")}
          </button>
        </>
      )}
    </nav>
  );
}
