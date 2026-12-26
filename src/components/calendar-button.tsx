"use client";

import { CalendarCheck, CalendarPlus, ExternalLink, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Question } from "@/server/calendar/google";
import type { CalendarDraft } from "@/server/calendar/service";
import { today } from "@/server/dates";
import { Drawer } from "./drawer";
import { DrawerButton, useFinish } from "./drawer-button";
import { TextField } from "./fields";
import styles from "./calendar-button.module.css";
import { formatDay } from "./format";
import { useForm } from "./use-form";

/** Нужный день в Google Календаре. Событие увидит тот, кому открыли общий календарь. */
const dayLink = (day: string) => `https://calendar.google.com/calendar/r/day/${day.split("-").map(Number).join("/")}`;

/** Событие в календаре компании: сначала предпросмотр, создание — только по кнопке. */
export function CalendarButton({ draft, title }: { draft: CalendarDraft; title: string }) {
  const t = useTranslations("calendar");
  const { saved, isStale, isConnected } = draft;
  if (!isConnected && !saved) return null;
  const isSaved = saved?.isSaved ?? false;
  return (
    <div className={styles.calendar}>
      {saved && isSaved && (
        <p>
          <CalendarCheck size={18} aria-hidden />
          <span>
            {t("inCalendar", { day: formatDay(saved.day), from: saved.from, to: saved.to })}{" "}
            <a className={styles.open} href={dayLink(saved.day)} target="_blank" rel="noreferrer">
              {t("open")} <ExternalLink size={15} aria-hidden />
            </a>
          </span>
        </p>
      )}
      {saved && (!isSaved || isStale) && (
        <p className={styles.warn}>
          <TriangleAlert size={18} aria-hidden />
          <span>
            {t(isSaved ? "stale" : saved.hasEvent ? "notMoved" : "notSaved")}
            {!isConnected && ` ${t("off")}`}
          </span>
        </p>
      )}
      {isConnected && (
        <DrawerButton label={t(!saved ? "add" : isSaved ? "move" : "retry")} icon={<CalendarPlus size={18} aria-hidden />}>
          {(close) => <EventDrawer draft={draft} title={title} onClose={close} />}
        </DrawerButton>
      )}
    </div>
  );
}

function EventDrawer({ draft, title, onClose }: { draft: CalendarDraft; title: string; onClose: () => void }) {
  const t = useTranslations("calendar");
  const delivery = useTranslations("delivery");
  const finish = useFinish();
  const router = useRouter();
  const { kind, id, saved, suggested, isStale } = draft;
  // Сохранённое время человек мог выбрать сам, поэтому оно важнее предложенного, пока доставку не перенесли.
  const start = saved && !isStale && saved.day >= today() ? { day: saved.day, from: saved.from, to: saved.to } : suggested;
  const { form, bind, send, pending, error } = useForm(start);
  const [question, setQuestion] = useState<Question | null>(null);
  const [choice, setChoice] = useState("");

  async function save() {
    const answer = question && { approval: { state: question.state, choice } };
    const result = await send<{ isMoved: boolean } | { question: Question }>("/calendar/events", "POST", { kind, id, ...form, ...answer });
    if (!result || !("question" in result)) return finish(result, t("done"));
    setQuestion(result.question);
    setChoice(result.question.options[0]?.value ?? "");
    return false;
  }

  /** Без ответа Google событие не добавлено. Свежая страница сразу скажет об этом. */
  function leave() {
    onClose();
    router.refresh();
  }

  if (question) {
    return (
      <Drawer
        title={t("confirm")}
        submitLabel={question.options.find(({ value }) => value === choice)?.label ?? t("add")}
        cancelLabel={t("deny")}
        pending={pending}
        error={error}
        onSubmit={save}
        onClose={leave}
      >
        <p className={styles.step}>{t("confirmWhy")}</p>
        <div className={styles.preview}><GoogleText text={question.message} /></div>
        {question.title && question.title !== question.message && <p>{question.title}</p>}
        {question.options.length > 1 && (
          <fieldset className={styles.options}>
            <legend className={styles.note}>{t("confirmChoice")}</legend>
            {question.options.map(({ value, label }) => (
              <label key={value}>
                <input type="radio" name="choice" value={value} checked={choice === value} onChange={() => setChoice(value)} /> {label}
              </label>
            ))}
          </fieldset>
        )}
      </Drawer>
    );
  }

  return (
    <Drawer
      title={t("title")}
      submitLabel={t(saved?.isSaved ? "move" : "add")}
      pending={pending}
      error={error}
      onSubmit={save}
      onClose={onClose}
    >
      <dl className={styles.preview}>
        <dt>{t("eventName")}</dt>
        <dd>{title}</dd>
        <dt>{t("eventText")}</dt>
        <dd>{t("eventLink")}</dd>
      </dl>
      <TextField label={delivery("day")} type="date" min={today()} {...bind("day")} />
      <div className={styles.time}>
        <TextField label={delivery("from")} type="time" {...bind("from")} />
        <TextField label={delivery("to")} type="time" {...bind("to")} />
      </div>
      <p className={styles.note}>{t("privacy")}</p>
    </Drawer>
  );
}

/** Google присылает описание с простой разметкой: строки и **жирный** текст. Остальное показываем как есть. */
const GoogleText = ({ text }: { text: string }) =>
  text.split("\n").filter((line) => line.trim()).map((line, row) => (
    <p key={row}>{line.split("**").map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part))}</p>
  ));
