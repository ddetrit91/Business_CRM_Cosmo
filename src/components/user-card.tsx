"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LogoutButton } from "./logout-button";
import styles from "./shell.module.css";

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");

type User = { name: string; position: string };

/** Кто вошёл. Нажатие открывает профиль. */
export function UserLink({ name, position, className = "" }: User & { className?: string }) {
  const t = useTranslations("nav");
  const isCurrent = usePathname() === "/profile";
  return (
    <Link href="/profile" className={`${styles.me} ${className}`} title={t("profile")} aria-current={isCurrent ? "page" : undefined}>
      <span className={styles.avatar} aria-hidden>{initialsOf(name)}</span>
      <span>
        <strong>{name}</strong>
        <small>{position}</small>
      </span>
    </Link>
  );
}

/** Карточка внизу плавающего меню: сотрудник и кнопка выхода. */
export function UserCard(user: User) {
  return (
    <div className={`${styles.person} ${styles.card}`}>
      <UserLink {...user} />
      <LogoutButton className={styles.logout} />
    </div>
  );
}
