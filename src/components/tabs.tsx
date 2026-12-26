"use client";

import { useEffect, useRef, type ReactNode } from "react";
import styles from "./page.module.css";

/** Разделы страницы. На узком экране лента прокручивается, поэтому открытый раздел сразу подводится под взгляд. */
export function Tabs({ label, current, children }: { label: string; current: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (nav.current && active) nav.current.scrollLeft = active.offsetLeft - (nav.current.clientWidth - active.offsetWidth) / 2;
  }, [current]);
  return (
    <nav ref={nav} data-guide="tabs" className={styles.tabs} aria-label={label}>
      {children}
    </nav>
  );
}
