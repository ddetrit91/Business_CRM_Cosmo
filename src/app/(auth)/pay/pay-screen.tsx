import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/logo";
import { toLocale } from "@/i18n/config";
import styles from "./pay.module.css";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>>; result: "success" | "cancel" };

/** Страница для клиента. Номера заказа и сумм здесь нет, и оплату она не подтверждает: это делает только сообщение платёжной системы. */
export async function PayScreen({ searchParams, result }: Props) {
  const { lang } = await searchParams;
  const locale = toLocale(typeof lang === "string" ? lang : undefined);
  const t = await getTranslations({ locale, namespace: "pay" });
  return (
    <main className={styles.page} lang={locale}>
      <Logo size={44} />
      <h1>{t(`${result}.title`)}</h1>
      <p>{t(`${result}.text`)}</p>
    </main>
  );
}
