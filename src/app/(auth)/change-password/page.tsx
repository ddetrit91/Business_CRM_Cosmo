import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LogoutButton } from "@/components/logout-button";
import { PasswordForm } from "@/components/password-form";
import { Preferences } from "@/components/preferences";
import { toTheme } from "@/i18n/config";
import { currentActor } from "@/server/page";
import styles from "./change-password.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await getTranslations("changePassword"))("title"),
});

export default async function ChangePasswordPage() {
  const actor = await currentActor();
  if (!actor) redirect("/login");
  if (!actor.mustChangePassword) redirect("/profile");
  const t = await getTranslations("changePassword");
  return (
    <main className={styles.page}>
      <Preferences theme={toTheme(actor.theme)} />
      <h1>{t("title")}</h1>
      <p className={styles.intro}>{t("intro")}</p>
      <PasswordForm redirectTo="/" />
      <div>
        <LogoutButton />
      </div>
    </main>
  );
}
