import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { THEME_COOKIE, toTheme } from "@/i18n/config";
import { currentActor } from "@/server/page";
import { LoginScreen } from "./login-screen";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("login"))("title") });

export default async function LoginPage() {
  if (await currentActor()) redirect("/");
  return <LoginScreen theme={toTheme((await cookies()).get(THEME_COOKIE)?.value)} />;
}
