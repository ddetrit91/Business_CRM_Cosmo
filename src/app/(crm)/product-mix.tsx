"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState, type CSSProperties } from "react";
import { formatNumber } from "@/components/format";
import styles from "./product-mix.module.css";

type Leader = { id: string; name: string; quantity: number; tone: number };
/** `id` пустой у «Остальных», `tone` — номер цвета. */
type Section = { id: string | null; name: string; net: number; percent: number; share: number; tone: number; leaders: Leader[] };
type Props = { sections: Section[]; leaders: Leader[]; quantity: number; days: number; href: string };

const colorOf = (tone: number) => ({ "--tone": `var(--pie-${tone})` }) as CSSProperties;
const keyOf = (section: Section) => section.id ?? "other";
/** Кусок виден, а доля округлилась до нуля. */
const percentOf = ({ percent }: Section) => (percent === 0 ? "<1%" : `${percent}%`);

/** «Пирог» — доли категорий в деньгах, рядом лидеры в штуках. Нажатие на кусок оставляет лидеров этой категории. */
export function ProductMix({ sections, leaders, quantity, days, href }: Props) {
  const t = useTranslations("mix");
  const common = useTranslations("common");
  const [chosen, setChosen] = useState<string | null>(null);
  const legend = useRef<HTMLUListElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  // После смены периода выбранной категории может уже не быть.
  const selected = sections.find((section) => keyOf(section) === chosen);
  const lit = sections.find((section) => keyOf(section) === hovered) ?? selected;
  const toggle = (key: string) => setChosen((now) => (now === key ? null : key));
  const shown = selected?.leaders ?? leaders;
  const max = shown[0]?.quantity ?? 0;
  const gap = sections.length > 1 ? 0.9 : 0;

  /** Кнопка после нажатия исчезает, поэтому фокус возвращается к категории в списке. */
  function showAll() {
    legend.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    setChosen(null);
  }

  function speed(count: number) {
    const perDay = count / days;
    if (perDay >= 1) return t("perDay", { value: formatNumber(Math.round(perDay * 10) / 10) });
    return t("every", { days: Math.round(days / count) });
  }

  return (
    <div className={styles.panel}>
      <div className={styles.inner}>
        <section>
          <h2>{t("title")}</h2>
          <p>{t("hint")}</p>
          <div className={styles.pie}>
            <svg viewBox="0 0 100 100" aria-hidden>
              {sections.map((section, index) => {
                const key = keyOf(section);
                const start = sections.slice(0, index).reduce((sum, item) => sum + item.share, 0);
                const length = Math.max(section.share - gap, 0.4);
                return (
                  <circle
                    key={key}
                    cx="50"
                    cy="50"
                    r="38"
                    pathLength="100"
                    style={colorOf(section.tone)}
                    strokeDasharray={`${length} ${100 - length}`}
                    strokeDashoffset={-start}
                    data-dim={lit !== undefined && lit !== section}
                    onClick={() => toggle(key)}
                    onPointerEnter={() => setHovered(key)}
                    onPointerLeave={() => setHovered(null)}
                  />
                );
              })}
            </svg>
            <p className={styles.center} aria-hidden>
              <strong>{lit ? percentOf(lit) : formatNumber(quantity)}</strong>
              <small>{lit ? t("ofSales") : t("pieces")}</small>
            </p>
            <ul ref={legend}>
              {sections.map((section) => {
                const key = keyOf(section);
                return (
                  <li key={key}>
                    <button type="button" aria-pressed={selected === section} style={colorOf(section.tone)} onClick={() => toggle(key)} onPointerEnter={() => setHovered(key)} onPointerLeave={() => setHovered(null)}>
                      <i aria-hidden />
                      <span>
                        {section.name}
                        <small>{common("money", { value: formatNumber(section.net) })}</small>
                      </span>
                      <strong>{percentOf(section)}</strong>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
        <section>
          <header>
            <h2>{t("leaders")}</h2>
            {selected && <button type="button" onClick={showAll}>{t("showAll")}</button>}
          </header>
          <p aria-live="polite">{selected ? selected.name : t("leadersHint")}</p>
          <ol className={styles.leaders}>
            {shown.map((item) => (
              <li key={item.id} style={{ ...colorOf(item.tone), "--share": `${(item.quantity / max) * 100}%` } as CSSProperties}>
                <Link href={`/inventory/${item.id}`}>{item.name}</Link>
                <strong>{t("count", { value: formatNumber(item.quantity) })}</strong>
                <span className={styles.bar} aria-hidden />
                {days > 1 && <small>{speed(item.quantity)}</small>}
              </li>
            ))}
          </ol>
          <Link href={href}>{t("all")}</Link>
        </section>
      </div>
    </div>
  );
}
