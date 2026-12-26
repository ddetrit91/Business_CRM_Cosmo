import Link from "next/link";
import { useTranslations } from "next-intl";
import styles from "./page.module.css";

type Props = {
  path: string;
  page: number;
  pages: number;
  params?: Record<string, string | string[] | undefined>;
  /** Для журналов, где записи идут от новых к старым. */
  byTime?: boolean;
};

export function Pager({ path, page, pages, params = {}, byTime }: Props) {
  const t = useTranslations("common");
  if (pages <= 1) return null;
  const href = (target: number) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (typeof value === "string") query.set(key, value);
    query.set("page", String(target));
    return `${path}?${query}`;
  };
  return (
    <nav className={styles.pager} aria-label={t("pager")}>
      {page > 1 && <Link href={href(page - 1)}>{t(byTime ? "newer" : "previous")}</Link>}
      <span>{t("page", { page, pages })}</span>
      {page < pages && <Link href={href(page + 1)}>{t(byTime ? "older" : "next")}</Link>}
    </nav>
  );
}
