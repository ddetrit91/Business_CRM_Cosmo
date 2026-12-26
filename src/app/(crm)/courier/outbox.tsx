"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { callApi, type ApiError, type ApiResult } from "@/components/api";
import { formatNumber } from "@/components/format";
import { useToast } from "@/components/toast";
import { uploadPhotos } from "../deliveries/photo-field";
import styles from "./courier.module.css";
import { readJobs, removeJob, saveJob, type Job } from "./outbox-store";

type NewJob = Omit<Job, "employeeId" | "problem">;
type Outcome = { state: "sent" | "waiting" } | { state: "rejected"; error: ApiError };
type Outbox = { jobs: Job[]; submit: (job: NewJob) => Promise<Outcome> };

const OutboxContext = createContext<Outbox>({ jobs: [], submit: async () => ({ state: "waiting" }) });
export const useOutbox = () => useContext(OutboxContext);
const RETRY_EVERY = 30_000;
/** Дольше человек перед открытой формой не ждёт: запись уже на телефоне и уйдёт сама. */
const FORM_WAIT = 12_000;

/** Сначала записывает результат доставки на телефон, потом отправляет. Обрыв связи или закрытая вкладка его не теряют. */
export function OutboxProvider({ employeeId, children }: { employeeId: string; children: ReactNode }) {
  const t = useTranslations("courier");
  const common = useTranslations("common");
  const router = useRouter();
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [needsLogin, setNeedsLogin] = useState(false);
  /** Отправки идут строго по одной. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const isFlushing = useRef(false);

  const enqueue = useCallback(<T,>(task: () => Promise<T>) => {
    const next = queue.current.then(task);
    queue.current = next.catch(() => undefined);
    return next;
  }, []);

  const refresh = useCallback(async () => {
    const own = (await readJobs().catch(() => [])).filter((job) => job.employeeId === employeeId);
    setJobs(own);
    return own;
  }, [employeeId]);

  /** Во второй вкладке мог войти другой сотрудник: под его именем запись не отправляется. */
  const isSignedIn = useCallback(async () => {
    const response = await fetch("/api/v1/me", { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!response || response.status >= 500) return "offline" as const;
    // Точка Wi-Fi со своей страницей входа отвечает «успешно», но не нашими данными.
    const person = await response.json().catch(() => null);
    if (response.ok && !person) return "offline" as const;
    const isOwn = response.ok && person.id === employeeId;
    setNeedsLogin(!isOwn);
    return isOwn ? ("yes" as const) : ("no" as const);
  }, [employeeId]);

  const send = useCallback(
    async ({ deliveryId, action, body, photos, key }: NewJob): Promise<ApiResult<unknown>> => {
      if ((await isSignedIn()) !== "yes") return { ok: false, error: { message: common("networkError"), fields: {}, status: 0, isTemporary: true } };
      const uploaded = await uploadPhotos(deliveryId, photos, common("networkError"), employeeId);
      return uploaded.ok ? callApi(`/deliveries/${deliveryId}/${action}`, "POST", body, common("networkError"), key, employeeId) : uploaded;
    },
    [common, isSignedIn, employeeId],
  );

  const reject = (job: Job, error: ApiError) => saveJob({ ...job, problem: Object.values(error.fields)[0] ?? error.message });

  /** Принятая запись заменяет прежние по той же доставке, которые сервер не принял. */
  const finish = async ({ key, deliveryId, body }: NewJob) => {
    await removeJob(key).catch(() => undefined);
    const money = (job: { body: Record<string, unknown> }) => Number(job.body.received ?? 0);
    for (const old of await readJobs().catch(() => [])) {
      // Деньги, которых нет в принятой записи, всё ещё нигде не учтены: предупреждение о них убирает только человек.
      const isReplaced = old.problem && old.employeeId === employeeId && old.deliveryId === deliveryId && money(old) <= money({ body });
      if (isReplaced) await removeJob(old.key);
    }
  };

  const flush = useCallback(async () => {
    if (isFlushing.current) return;
    isFlushing.current = true;
    try {
      let sent = 0;
      const waiting = (await refresh()).filter((job) => !job.problem);
      for (const { key } of waiting) {
        const result = await enqueue(async () => {
          // Пока ждали очереди, запись могла уйти вместе с формой.
          const job = (await readJobs()).find((item) => item.key === key);
          if (!job || job.problem) return null;
          const answer = await send(job);
          if (answer.ok) await finish(job);
          else if (!answer.error.isTemporary) await reject(job, answer.error);
          return answer;
        });
        if (result?.ok) sent += 1;
        // Нет связи — ждать остальным. Сбой сервера на одной записи другие не держит.
        if (result?.ok === false && result.error.status === 0) break;
      }
      await refresh();
      if (sent > 0) {
        toast(t("sent"));
        router.refresh();
      }
    } finally {
      isFlushing.current = false;
    }
  }, [refresh, enqueue, send, router, toast, t]);

  useEffect(() => {
    void flush();
    const onOnline = () => void flush();
    const timer = setInterval(onOnline, RETRY_EVERY);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [flush]);

  const submit = useCallback(
    async (input: NewJob): Promise<Outcome> => {
      const job: Job = { ...input, employeeId };
      const isStored = await saveJob(job).then(() => true, () => false);
      const attempt = enqueue(async (): Promise<Outcome> => {
        const result = await send(job);
        if (!result.ok && result.error.isTemporary) {
          return isStored ? { state: "waiting" } : { state: "rejected", error: { ...result.error, message: t("storageFailed") } };
        }
        if (!result.ok) {
          // Панель могли закрыть, не дождавшись ответа. Отказ остаётся на экране, пока запись не отправят заново.
          await reject(job, result.error).catch(() => undefined);
          return { state: "rejected", error: result.error };
        }
        await finish(job);
        return { state: "sent" };
      });
      const patience = new Promise<Outcome>((resolve) => setTimeout(() => resolve({ state: "waiting" }), FORM_WAIT));
      const outcome = await (isStored ? Promise.race([attempt, patience]) : attempt);
      await refresh();
      if (outcome.state === "waiting") {
        void attempt.then(async (late) => {
          await refresh();
          if (late.state !== "sent") return;
          toast(t("sent"));
          router.refresh();
        });
      }
      return outcome;
    },
    [send, employeeId, enqueue, refresh, router, toast, t],
  );

  const waiting = jobs.filter((job) => !job.problem);
  return (
    <OutboxContext value={{ jobs, submit }}>
      {waiting.length > 0 && (
        <div className={styles.waiting} role="status">
          <p>{t(needsLogin ? "waitingLogin" : "waiting", { count: waiting.length })}</p>
          {needsLogin ? (
            <a href="/login" className="button">{t("login")}</a>
          ) : (
            <button type="button" className="button" onClick={() => void flush()}>{t("sendNow")}</button>
          )}
        </div>
      )}
      {jobs.filter((job) => job.problem).map((job) => <Rejected key={job.key} job={job} onForget={() => void removeJob(job.key).then(refresh)} />)}
      {children}
    </OutboxContext>
  );
}

function Rejected({ job, onForget }: { job: Job; onForget: () => void }) {
  const t = useTranslations("courier");
  const common = useTranslations("common");
  const [isAsking, setIsAsking] = useState(false);
  const received = Number(job.body.received ?? 0);
  return (
    <div className={styles.rejected} role="alert">
      <p>
        <strong>{t("rejected", { number: job.orderNumber })}</strong> {job.problem}
      </p>
      {/* Деньги уже у курьера, хотя в системе их нет: об этом должен узнать менеджер. */}
      {received > 0 && <p>{t("tookMoney", { value: common("money", { value: formatNumber(received) }) })}</p>}
      <div className={styles.buttons}>
        <Link href={`/courier/${job.deliveryId}`} className="button">{t("openAgain")}</Link>
        <button type="button" className="button" onClick={() => (isAsking ? onForget() : setIsAsking(true))}>{isAsking ? common("confirm") : t("forget")}</button>
      </div>
    </div>
  );
}
