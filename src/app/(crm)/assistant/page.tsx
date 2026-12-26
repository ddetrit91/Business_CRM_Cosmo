import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import page from "@/components/page.module.css";
import { Scene } from "@/components/scene";
import table from "@/components/table.module.css";
import { isAssistantEnabled } from "@/server/assistant/gemini";
import { getConversation, listConversations } from "@/server/assistant/service";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { requireOffice } from "@/server/page";
import { Chat } from "./chat";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("assistant"))("title") });

export default async function AssistantPage({ searchParams }: Props) {
  const actor = await requireOffice();
  const { c } = await searchParams;
  const db = await getDb();
  const [t, conversations, current] = await Promise.all([
    getTranslations("assistant"),
    listConversations(db, actor),
    c
      ? getConversation(db, actor, c).catch((error: unknown) => {
          if (error instanceof AppError && error.status === 404) notFound();
          throw error;
        })
      : null,
  ]);
  const isEnabled = isAssistantEnabled();
  return (
    <>
      <header className={page.heading}>
        <Scene name="assistant" />
        <h1>{t("title")}</h1>
        <p>{t(actor.role === "admin" ? "introAdmin" : "introManager")}</p>
      </header>
      {!isEnabled && <p className={table.empty}>{t(actor.role === "admin" ? "offAdmin" : "off")}</p>}
      {(isEnabled || conversations.length > 0) && <Chat key={current?.id ?? "new"} conversations={conversations} current={current} isEnabled={isEnabled} isAdmin={actor.role === "admin"} />}
    </>
  );
}
