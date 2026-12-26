"use client";

import { Copy, Printer } from "lucide-react";
import { useState } from "react";
import styles from "./receipt.module.css";

export function ReceiptButtons({ labels }: { labels: { print: string; copy: string; copied: string } }) {
  const [isCopied, setIsCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setIsCopied(true);
    } catch {
      window.prompt(labels.copy, window.location.href);
    }
  }
  return (
    <div className={styles.buttons}>
      <button type="button" className="button primary" onClick={() => window.print()}>
        <Printer size={18} aria-hidden /> {labels.print}
      </button>
      <button type="button" className="button" onClick={copy}>
        <Copy size={18} aria-hidden /> <span aria-live="polite">{isCopied ? labels.copied : labels.copy}</span>
      </button>
    </div>
  );
}
