"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { SelectField, TextField } from "./fields";
import styles from "./page.module.css";

type Select = { name: string; label: string; fallback: string; options: { value: string; label: string }[] };

/** Поиск и фильтры хранятся в адресе страницы: ссылкой можно поделиться, а «Назад» возвращает прежний список. */
export function ListFilters({ search, selects }: { search?: string; selects: Select[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const applied = params.get("q") ?? "";
  const [query, setQuery] = useState(applied);
  const [isPending, startTransition] = useTransition();
  const sent = useRef(applied);

  function apply(name: string, value: string) {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete("page");
    startTransition(() => router.replace(`${pathname}?${next}`, { scroll: false }));
  }

  useEffect(() => {
    if (query.trim() === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = query.trim();
      apply("q", sent.current);
    }, 250);
    return () => clearTimeout(timer);
  });

  // Адрес сменился не из этого поля, например кнопкой «Назад».
  useEffect(() => {
    if (applied === sent.current) return;
    sent.current = applied;
    setQuery(applied);
  }, [applied]);

  return (
    <div data-guide="filters" className={styles.filters} aria-busy={isPending}>
      {search && <TextField label={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />}
      {selects.map(({ name, label, fallback, options }) => (
        <SelectField
          key={name}
          label={label}
          value={params.get(name) ?? fallback}
          onChange={(event) => apply(name, event.target.value === fallback ? "" : event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </SelectField>
      ))}
    </div>
  );
}
