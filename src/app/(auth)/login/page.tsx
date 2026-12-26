import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { THEME_COOKIE, TIME_ZONE, toTheme } from "@/i18n/config";
import { currentActor } from "@/server/page";
import { LoginScreen, type DayPart } from "./login-screen";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("login"))("title") });

/** Время компании, а не сервера: сайт работает за границей. */
function dayPart(): DayPart {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: TIME_ZONE }).format(new Date()));
  if (hour >= 5 && hour < 12) return "morning";
  return hour >= 12 && hour < 18 ? "day" : "evening";
}

export default async function LoginPage() {
  if (await currentActor()) redirect("/");
  return <LoginScreen theme={toTheme((await cookies()).get(THEME_COOKIE)?.value)} dayPart={dayPart()} />;
}
