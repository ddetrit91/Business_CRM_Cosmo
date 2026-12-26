"use client";

import { Maximize2, Plus, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { callApi } from "@/components/api";
import type { AssistantMessage, Conversation } from "@/server/assistant/service";
import { Backdrop } from "./backdrop";
import { isWaiting, Talk, type Question } from "./talk";
import styles from "./widget.module.css";

const CHECK_EVERY = 4_000;
const PHONE = "(max-width: 860px)";
/** Вопрос без ответа старше этого — уже не тот, что отправили сейчас. */
const JUST_ASKED = 3 * 60_000;

const loadConversation = (id: string) => callApi<{ messages: AssistantMessage[] }>(`/assistant/conversations/${id}`, "GET", undefined, "");

/** Связь оборвалась на первом вопросе, но сервер мог его принять: ищем начатый разговор. */
async function findStarted(question: string) {
  const list = await callApi<Conversation[]>("/assistant/conversations", "GET", undefined, "");
  const latest = list.ok ? list.data[0] : undefined;
  if (!latest) return null;
  const found = await loadConversation(latest.id);
  const [first] = found.ok ? found.data.messages : [];
  return first?.question === question && Date.now() - Date.parse(String(first.createdAt)) < JUST_ASKED ? [first] : null;
}

/**
 * Ассистент поверх любого раздела. Живёт в общей оболочке, поэтому при переходе между разделами
 * разговор и ожидание ответа сохраняются. В самом разделе «Ассистент» значок не нужен.
 */
export function AssistantWidget({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations("assistant");
  const common = useTranslations("common");
  const isOwnPage = usePathname() === "/assistant";
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [sending, setSending] = useState<Question | null>(null);
  const [error, setError] = useState("");
  /** Чем кончился вопрос, пока окно было закрыто. */
  const [news, setNews] = useState<"ready" | "failed" | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const isVisible = isOpen && !isOwnPage;
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const isWatching = useRef(false);
  const conversationId = messages[0]?.conversationId;
  // Разговор открыли в разделе: дальше окно само не всплывает.
  if (isOwnPage && isOpen) setIsOpen(false);
  const hasPending = !sending && messages.some((item) => isWaiting(item, sending));

  useEffect(() => {
    const wasVisible = isWatching.current;
    isWatching.current = isVisible;
    if (isVisible) {
      focusInside();
      body.current?.scrollTo({ top: body.current.scrollHeight });
    } else if (wasVisible) toggle.current?.focus();
  }, [isVisible]);

  // На телефоне окно закрывает весь экран: раздел под ним недоступен и для клавиатуры, и для чтения вслух.
  useEffect(() => {
    if (!isVisible) return;
    const phone = matchMedia(PHONE);
    const behind = [...(panel.current?.parentElement?.children ?? [])].filter((node): node is HTMLElement => node instanceof HTMLElement && node !== panel.current);
    const apply = () => behind.forEach((node) => (node.inert = phone.matches));
    apply();
    phone.addEventListener("change", apply);
    return () => {
      phone.removeEventListener("change", apply);
      behind.forEach((node) => (node.inert = false));
    };
  }, [isVisible]);

  // Тот же разговор могли продолжить в разделе «Ассистент», а прерванный ответ — дописаться на сервере.
  useEffect(() => {
    if (!isVisible || !conversationId || sending) return;
    let isStale = false;
    const load = async () => {
      const result = await loadConversation(conversationId);
      if (!isStale && result.ok) setMessages(result.data.messages);
    };
    void load();
    const timer = hasPending ? setInterval(load, CHECK_EVERY) : undefined;
    return () => {
      isStale = true;
      clearInterval(timer);
    };
  }, [isVisible, conversationId, sending, hasPending]);

  /** С мышью — сразу в поле. На телефоне поле подняло бы клавиатуру, поэтому фокус получает окно. */
  function focusInside() {
    (matchMedia("(pointer: fine)").matches ? input.current : panel.current)?.focus();
  }

  async function send(next: Question) {
    if (sending) return false;
    setError("");
    setSending(next);
    focusInside(); // нажатая кнопка исчезнет или погаснет
    const request = next.messageId ? { messageId: next.messageId } : { question: next.question, conversationId: conversationId ?? null };
    const result = await callApi<AssistantMessage>("/assistant/messages", "POST", request, common("networkError"));
    const started = !result.ok && result.error.isTemporary && !next.messageId && !conversationId ? await findStarted(next.question) : null;
    setSending(null);
    if (!isWatching.current) setNews(result.ok && result.data.answer ? "ready" : "failed");
    if (started) {
      setMessages(started);
      return true;
    }
    if (!result.ok) {
      setError(result.error.fields.question ?? result.error.message);
      return false;
    }
    const fresh = result.data;
    setMessages((list) => (list.some((item) => item.id === fresh.id) ? list.map((item) => (item.id === fresh.id ? fresh : item)) : [...list, fresh]));
    return true;
  }

  function open() {
    setNews(null);
    setIsOpen(true);
  }
  const close = () => setIsOpen(false);
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") close();
  }
  /** На телефоне окно закрывает раздел целиком, поэтому переход по ссылке его сворачивает. */
  function onLinkClick(event: MouseEvent) {
    if ((event.target as Element).closest("a") && matchMedia(PHONE).matches) close();
  }

  return (
    <>
      <button ref={toggle} data-guide="assistant" type="button" hidden={isOwnPage} className={`${styles.toggle} ${styles.ripple}`} data-open={isOpen} aria-expanded={isOpen} aria-label={news ? `${t("widget.open")}. ${t(`widget.${news}`)}` : t("widget.open")} title={t("widget.open")} onClick={isOpen ? close : open}>
        <Agent isThinking={sending !== null} />
        {news && <span className={styles.news} />}
      </button>
      <p role="status" className={styles.status}>{news && !isOwnPage && t(`widget.${news}`)}</p>
      {/* Окно не удаляется ни при закрытии, ни в разделе «Ассистент»: недописанный вопрос остаётся в поле. */}
      <div ref={panel} role="dialog" tabIndex={-1} aria-label={t("title")} className={styles.panel} hidden={!isVisible} onKeyDown={onKeyDown} onClick={onLinkClick}>
        <header>
          <span className={styles.ripple}>
            <Agent isThinking={sending !== null} />
          </span>
          <h2>{t("title")}</h2>
          <button type="button" aria-label={t("new")} title={t("new")} disabled={messages.length === 0 || sending !== null} onClick={() => { setMessages([]); setError(""); focusInside(); }}>
            <Plus size={20} aria-hidden />
          </button>
          <Link href={conversationId ? `/assistant?c=${conversationId}` : "/assistant"} aria-label={t("widget.full")} title={t("widget.full")}>
            <Maximize2 size={18} aria-hidden />
          </Link>
          <button type="button" aria-label={common("close")} title={common("close")} onClick={close}>
            <X size={20} aria-hidden />
          </button>
        </header>
        <Backdrop isCalm={messages.length > 0 && !sending && !hasPending} />
        <div ref={body} className={styles.body}>
          {messages.length === 0 && !sending && <p className={styles.hint}>{t("widget.hint")}</p>}
          <Talk messages={messages} sending={sending} error={error} isEnabled isAdmin={isAdmin} onSend={send} input={input} />
        </div>
      </div>
    </>
  );
}

/** Помощник-колба. Пока готовится ответ, жидкость в ней поднимается и опускается. */
function Agent({ isThinking }: { isThinking: boolean }) {
  const clip = useId();
  return (
    <svg viewBox="0 0 48 48" className={styles.agent} data-thinking={isThinking} aria-hidden>
      <path d="M19 8h10v8a15 15 0 1 1-10 0z" className={styles.glass} />
      <clipPath id={clip}><path d="M19 8h10v8a15 15 0 1 1-10 0z" /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect x="6" y="25" width="36" height="24" className={styles.liquid} />
      </g>
      <rect x="16" y="4" width="16" height="6" rx="2.5" className={styles.cap} />
      <circle cx="19" cy="30" r="2.6" className={styles.eye} />
      <circle cx="29" cy="30" r="2.6" className={styles.eye} />
      <path d="M20.5 36q3.5 3 7 0" className={styles.smile} />
    </svg>
  );
}
