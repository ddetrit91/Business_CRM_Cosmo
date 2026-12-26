"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { callApi } from "@/components/api";
import styles from "@/components/assistant/assistant.module.css";
import { isWaiting, Talk, type Question } from "@/components/assistant/talk";
import type { AssistantMessage, Conversation } from "@/server/assistant/service";

type Props = { conversations: Conversation[]; current: { id: string; messages: AssistantMessage[] } | null; isEnabled: boolean; isAdmin: boolean };

const CHECK_EVERY = 4_000;

export function Chat({ conversations, current, isEnabled, isAdmin }: Props) {
  const t = useTranslations("assistant");
  const common = useTranslations("common");
  const router = useRouter();
  const [sending, setSending] = useState<Question | null>(null);
  const [error, setError] = useState("");
  const [answered, setAnswered] = useState<AssistantMessage[]>([]);

  const saved = current?.messages ?? [];
  // Ответ уже пришёл, а страница с сервера ещё нет.
  const messages = [...saved.map((item) => answered.find((fresh) => fresh.id === item.id) ?? item), ...answered.filter((fresh) => !saved.some((item) => item.id === fresh.id))];
  const hasPending = !sending && messages.some((item) => isWaiting(item, sending));

  // Страницу закрыли до ответа и открыли снова: он появится, когда будет готов.
  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(() => router.refresh(), CHECK_EVERY);
    return () => clearInterval(timer);
  }, [hasPending, router]);

  async function send(next: Question) {
    if (sending) return false;
    setError("");
    setSending(next);
    const body = next.messageId ? { messageId: next.messageId } : { question: next.question, conversationId: current?.id ?? null };
    const result = await callApi<AssistantMessage>("/assistant/messages", "POST", body, common("networkError"));
    setSending(null);
    if (!result.ok) {
      setError(result.error.fields.question ?? result.error.message);
      router.refresh();
      return false;
    }
    const fresh = result.data;
    setAnswered((list) => [...list.filter((item) => item.id !== fresh.id), fresh]);
    if (current) router.refresh();
    else router.replace(`/assistant?c=${fresh.conversationId}`);
    return true;
  }

  return (
    <div className={styles.layout}>
      {conversations.length > 0 && (
        <nav className={styles.history} aria-label={t("history")}>
          <Link href="/assistant" className="button">
            <Plus size={18} aria-hidden /> {t("new")}
          </Link>
          <ul>
            {conversations.map((item) => (
              <li key={item.id}>
                <Link href={`/assistant?c=${item.id}`} aria-current={item.id === current?.id ? "page" : undefined}>
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <Talk messages={messages} sending={sending} error={error} isEnabled={isEnabled} isAdmin={isAdmin} onSend={send} />
    </div>
  );
}
