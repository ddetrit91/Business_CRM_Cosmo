import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PasswordForm } from "@/components/password-form";
import { Preferences } from "@/components/preferences";
import { toTheme } from "@/i18n/config";
import { currentDesign, currentMenu } from "@/i18n/design";
import { requireActor } from "@/server/page";
import styles from "./profile.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("profile"))("title") });

export default async function ProfilePage() {
  const actor = await requireActor();
  const t = await getTranslations();
  return (
    <>
      <header>
        <h1>{actor.fullName}</h1>
        <p className={styles.meta}>
          {actor.position}. {t("employees.fields.login")}: {actor.login}
        </p>
      </header>
      <section className={styles.section}>
        <h2>{t("profile.interface")}</h2>
        <Preferences theme={toTheme(actor.theme)} design={await currentDesign()} menu={await currentMenu()} />
      </section>
      <section className={styles.section}>
        <h2>{t("profile.password")}</h2>
        <PasswordForm />
      </section>
    </>
  );
}
