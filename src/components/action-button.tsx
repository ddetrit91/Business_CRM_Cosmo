"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { callApi, type Method } from "./api";
import { useToast } from "./toast";
import { newRepeatKey } from "./use-form";

type Props = {
  path: string;
  method?: Method;
  body?: unknown;
  /** Сообщение после успеха. */
  done: string;
  /** Для действий, которые нельзя отменить: первый клик только спрашивает. */
  confirm?: boolean;
  /** Куда перейти после успеха, если записи больше нет. */
  next?: string;
  className?: string;
  label?: string;
  children: ReactNode;
};

/** Действие без формы: один запрос, сообщение и обновлённая страница. */
export function ActionButton({ path, method = "PATCH", body, done, confirm, next, className = "button", label, children }: Props) {
  const common = useTranslations("common");
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState(false);
  const repeatKey = useRef<string>(undefined);

  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 4000);
    return () => clearTimeout(timer);
  }, [asking]);

  async function run() {
    if (confirm && !asking) return setAsking(true);
    setAsking(false);
    setPending(true);
    const result = await callApi(path, method, body ?? {}, common("networkError"), (repeatKey.current ??= newRepeatKey()));
    setPending(false);
    // Ответа не было — следующий клик повторит то же действие, а не выполнит его второй раз.
    if (result.ok || !result.error.isTemporary) repeatKey.current = undefined;
    toast(result.ok ? done : result.error.message);
    if (result.ok && next) router.push(next);
    if (result.ok) router.refresh();
  }

  return (
    <button type="button" className={className} aria-label={asking ? undefined : label} title={label} disabled={pending} onClick={run}>
      {asking ? common("confirm") : children}
    </button>
  );
}
