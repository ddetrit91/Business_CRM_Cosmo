"use client";

import { useTranslations } from "next-intl";
import styles from "@/components/message-page.module.css";
import { Scene } from "@/components/scene";

export default function ErrorPage({ retry }: { retry: () => void }) {
  const t = useTranslations("errorPage");
  return (
    <div className={styles.page} role="alert">
      <Scene name="broken" />
      <h1>{t("title")}</h1>
      <p>{t("text")}</p>
      <button type="button" className="button primary" onClick={retry}>{t("retry")}</button>
    </div>
  );
}
