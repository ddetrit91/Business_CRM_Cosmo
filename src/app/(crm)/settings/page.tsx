import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getDb } from "@/server/db/client";
import { requireAdmin } from "@/server/page";
import { readConnections } from "@/server/settings/connections";
import { readSettings } from "@/server/settings/service";
import { Connections } from "./connections";
import { SettingsForm } from "./settings-form";
import page from "@/components/page.module.css";
import { Scene } from "@/components/scene";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("settings"))("title") });

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireAdmin();
  const db = await getDb();
  const [t, settings, connections, { calendar }] = await Promise.all([getTranslations("settings"), readSettings(db, actor), readConnections(db, actor), searchParams]);
  return (
    <>
      <header className={page.header}>
        <Scene name="settings" />
        <h1>{t("title")}</h1>
      </header>
      <SettingsForm settings={settings} />
      <Connections items={connections} calendarResult={calendar} />
    </>
  );
}
