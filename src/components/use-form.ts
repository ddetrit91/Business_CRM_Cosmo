"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { callApi, type ApiError, type Method } from "./api";

/** Одинаков при всех попытках отправить эту форму, поэтому повтор после обрыва связи не выполнит действие дважды. */
export const newRepeatKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

export function useForm<T extends object>(initial: T) {
  const common = useTranslations("common");
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const repeatKey = useRef<string>(undefined);

  /** Убирает ошибки исправленных полей. Без списка убирает все: например, когда удалили строку и номера сдвинулись. */
  const clearErrors = (names?: string[]) =>
    setError((current) => {
      const fields = Object.entries(current?.fields ?? {});
      const left = names ? fields.filter(([name]) => !names.includes(name)) : [];
      if (names && left.length === fields.length) return current;
      return current && left.length > 0 ? { ...current, fields: Object.fromEntries(left) } : null;
    });

  const set = (change: Partial<T>) => {
    setForm((current) => ({ ...current, ...change }));
    clearErrors(Object.keys(change));
  };
  const bind = <K extends keyof T & string>(key: K) => ({
    name: key,
    value: form[key],
    error: error?.fields[key],
    onChange: (event: { target: { value: string } }) => set({ [key]: event.target.value } as Partial<T>),
  });

  /** Возвращает ответ сервера или null, если нужно исправить форму. */
  async function send<R>(path: string, method: Method, body: unknown) {
    setPending(true);
    repeatKey.current ??= newRepeatKey();
    const result = await callApi<R>(path, method, body, common("networkError"), repeatKey.current);
    setPending(false);
    setError(result.ok ? null : result.error);
    // После обрыва связи действие могло выполниться, а после отказа данные могли устареть.
    if (!result.ok) router.refresh();
    return result.ok ? result.data : null;
  }

  return { form, set, bind, send, pending, error: error?.message, fieldErrors: error?.fields ?? {}, clearErrors };
}
