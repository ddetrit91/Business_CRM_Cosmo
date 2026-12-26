import Link from "next/link";
import { useTranslations } from "next-intl";
import styles from "@/components/message-page.module.css";
import { Scene } from "@/components/scene";

export default function NotFound() {
  const t = useTranslations("notFound");
  return (
    <div className={styles.page}>
      <Scene name="nothing" />
      <h1>{t("title")}</h1>
      <p>{t("text")}</p>
      <Link href="/" className="button primary">{t("back")}</Link>
    </div>
  );
}
