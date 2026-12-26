"use client";

import { CalendarCheck, CalendarPlus, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CalendarDraft } from "@/server/calendar/service";
import { today } from "@/server/dates";
import { Drawer } from "./drawer";
import { DrawerButton, useFinish } from "./drawer-button";
import { TextField } from "./fields";
import styles from "./calendar-button.module.css";
import { formatDay } from "./format";
import { useForm } from "./use-form";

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
          <CalendarCheck size={18} aria-hidden /> {t("inCalendar", { day: formatDay(saved.day), from: saved.from, to: saved.to })}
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
  const { kind, id, saved, suggested, isStale } = draft;
  // Сохранённое время человек мог выбрать сам, поэтому оно важнее предложенного, пока доставку не перенесли.
  const start = saved && !isStale && saved.day >= today() ? { day: saved.day, from: saved.from, to: saved.to } : suggested;
  const { form, bind, send, pending, error } = useForm(start);
  return (
    <Drawer
      title={t("title")}
      submitLabel={t(saved?.isSaved ? "move" : "add")}
      pending={pending}
      error={error}
      onSubmit={async () => finish(await send("/calendar/events", "POST", { kind, id, ...form }), t("done"))}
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
