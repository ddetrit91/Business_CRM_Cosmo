"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toLocale } from "@/i18n/config";
import type { SearchResult } from "@/server/search/service";
import { callApi } from "./api";
import { localName } from "./format";
import styles from "./global-search.module.css";
import shell from "./shell.module.css";

const DELAY = 250;

/** Поиск по заказам, клиентам и товарам сразу. Открывается кнопкой или Ctrl+K. */
export function GlobalSearch() {
  const t = useTranslations("search");
  const common = useTranslations("common");
  const orders = useTranslations("orders");
  const locale = toLocale(useLocale());
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; result: SearchResult | null; error: string } | null>(null);
  const text = query.trim();
  const isReady = text.length >= 2;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // event.code не зависит от раскладки: на русской буква другая.
      if (!(event.ctrlKey || event.metaKey) || event.code !== "KeyK") return;
      event.preventDefault();
      // Поверх открытой формы поиск увёл бы со страницы и потерял введённое.
      if (!document.querySelector("dialog[open]")) dialog.current?.showModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!isReady) return;
    let isStale = false;
    const timer = setTimeout(async () => {
      const result = await callApi<SearchResult>(`/search?q=${encodeURIComponent(text)}`, "GET", undefined, common("networkError"));
      if (!isStale) setFound({ query: text, result: result.ok ? result.data : null, error: result.ok ? "" : result.error.message });
    }, DELAY);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [text, isReady, common]);

  const result = isReady ? found?.result : null;
  const groups = result
    ? [
        { title: t("orders"), links: result.orders.map((item) => ({ href: `/orders/${item.id}`, name: item.number, note: `${item.clientName}, ${orders(`statuses.${item.status}`).toLowerCase()}` })) },
        { title: t("clients"), links: result.clients.map((item) => ({ href: `/clients/${item.id}`, name: item.fullName, note: item.salon })) },
        { title: t("products"), links: result.products.map((item) => ({ href: `/inventory/${item.id}`, name: localName(locale, item), note: item.sku })) },
      ].filter((group) => group.links.length > 0)
    : [];
  const close = () => dialog.current?.close();
  function openFirst(event: FormEvent) {
    event.preventDefault();
    const first = groups[0]?.links[0];
    // Пока список относится к прежнему запросу, Enter открыл бы не то.
    if (!first || found?.query !== text) return;
    close();
    router.push(first.href);
  }

  return (
    <>
      <button type="button" className={shell.search} onClick={() => dialog.current?.showModal()}>
        <Search size={20} aria-hidden />
        <span>{t("title")}</span>
        <kbd aria-hidden>Ctrl K</kbd>
      </button>
      <dialog ref={dialog} className={styles.dialog} aria-label={t("title")} onClose={() => setQuery("")} onClick={(event) => event.target === event.currentTarget && close()}>
        <form onSubmit={openFirst} role="search">
          <Search size={20} aria-hidden />
          <input type="search" autoFocus aria-label={t("title")} placeholder={t("placeholder")} value={query} maxLength={100} autoComplete="off" onChange={(event) => setQuery(event.target.value)} />
          <button type="button" className="button" onClick={close}>
            {common("close")}
          </button>
        </form>
        <div className={styles.results} aria-live="polite">
          {!isReady && <p>{t("hint")}</p>}
          {isReady && !found && <p>{t("searching")}</p>}
          {isReady && found?.error && <p role="alert">{found.error}</p>}
          {isReady && found?.query === text && result && groups.length === 0 && <p>{t("empty")}</p>}
          {groups.map(({ title, links }) => (
            <section key={title}>
              <h2>{title}</h2>
              <ul>
                {links.map(({ href, name, note }) => (
                  <li key={href}>
                    <Link href={href} onClick={close}>
                      <span>{name}</span>
                      {note && <small>{note}</small>}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </dialog>
    </>
  );
}
