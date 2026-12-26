"use client";

import { ArrowUp, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from "react";
import { formatDay } from "@/components/format";
import type { AssistantMessage } from "@/server/assistant/service";
import { AnswerText } from "./answer-text";
import styles from "./assistant.module.css";

/** Новый вопрос или повтор прежнего, на который ответить не удалось. */
export type Question = { question: string; messageId?: string };
type Props = {
  messages: AssistantMessage[];
  /** Вопрос, на который сейчас ждём ответ. */
  sending: Question | null;
  error: string;
  isEnabled: boolean;
  isAdmin: boolean;
  /** Возвращает false, если вопрос не дошёл: тогда его текст остаётся в поле. */
  onSend: (next: Question) => Promise<boolean>;
  input?: Ref<HTMLTextAreaElement>;
};

const PROBLEMS = ["refused", "too_long", "timeout", "unavailable"] as const;
const toProblem = (value: string) => PROBLEMS.find((problem) => problem === value) ?? "unavailable";
const EXAMPLES = { admin: ["revenue", "low", "team", "debts"], manager: ["revenue", "inactive", "late", "enough"] } as const;

export const isWaiting = (item: AssistantMessage, sending: Question | null) => sending?.messageId === item.id || (!item.answer && !item.problem);

/** Разговор с ассистентом: примеры, вопросы с ответами и поле ввода. Общий для раздела и для окна поверх CRM. */
export function Talk({ messages, sending, error, isEnabled, isAdmin, onSend, input }: Props) {
  const t = useTranslations("assistant");
  const [question, setQuestion] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [messages.length, sending]);

  async function ask(text: string) {
    // Пока ждали, в поле могли начать новый вопрос: его не затираем.
    if (!(await onSend({ question: text }))) setQuestion((draft) => draft || text);
  }
  function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = question.trim();
    if (!text || sending) return;
    setQuestion("");
    void ask(text);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  const isEmpty = messages.length === 0 && !sending;
  return (
    <section className={styles.talk} aria-label={t("talk")}>
      {isEmpty && isEnabled && (
        <div className={styles.examples}>
          <h2>{t("ask")}</h2>
          <ul>
            {EXAMPLES[isAdmin ? "admin" : "manager"].map((name) => (
              <li key={name}>
                <button type="button" onClick={() => void ask(t(`examples.${name}`))}>
                  {t(`examples.${name}`)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ol className={styles.messages} aria-live="polite">
        {messages.map((item) => (
          <li key={item.id}>
            <h2>{item.question}</h2>
            {isWaiting(item, sending) && <Thinking />}
            {item.answer && <AnswerText text={item.answer} />}
            {item.answer && item.sources.length > 0 && (
              <p className={styles.sources}>
                {t("sources")}{" "}
                {item.sources.map(({ page, href, from, to }) => (
                  <Link key={href} href={href}>
                    {t(`pages.${page}`)}
                    {from && to && ` ${from === to ? formatDay(from) : `${formatDay(from)}–${formatDay(to)}`}`}
                  </Link>
                ))}
              </p>
            )}
            {item.problem && !isWaiting(item, sending) && (
              <div className={styles.problem}>
                <p>{t(`problems.${toProblem(item.problem)}`)}</p>
                {isEnabled && (
                  <button type="button" className="button" disabled={sending !== null} onClick={() => void onSend({ question: item.question, messageId: item.id })}>
                    <RotateCcw size={18} aria-hidden /> {t("retry")}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
        {sending && !sending.messageId && (
          <li>
            <h2>{sending.question}</h2>
            <Thinking />
          </li>
        )}
      </ol>
      <div ref={end} className={styles.end} />
      {isEnabled && (
        <form className={styles.composer} onSubmit={submit}>
          {error && <p role="alert">{error}</p>}
          <div>
            <textarea ref={input} aria-label={t("placeholder")} placeholder={t("placeholder")} value={question} maxLength={1000} rows={1} onChange={(event) => setQuestion(event.target.value)} onKeyDown={onKeyDown} />
            <button type="submit" className="button primary" aria-label={t("send")} disabled={sending !== null || question.trim().length < 2}>
              <ArrowUp size={20} aria-hidden />
            </button>
          </div>
          <small>{t("privacy")}</small>
        </form>
      )}
    </section>
  );
}

function Thinking() {
  const t = useTranslations("assistant");
  return (
    <p className={styles.thinking}>
      <span aria-hidden>
        <i />
        <i />
        <i />
      </span>
      {t("thinking")}
    </p>
  );
}
