"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import styles from "./drawer.module.css";
import { FormError } from "./fields";

type Props = {
  title: string;
  submitLabel: string;
  cancelLabel?: string;
  pending: boolean;
  error?: string;
  /** Возвращает true, когда всё сохранено и панель можно закрыть. */
  onSubmit: () => Promise<boolean>;
  onClose: () => void;
  children: ReactNode;
};

/** Боковая панель с формой. */
export function Drawer({ title, submitLabel, cancelLabel, pending, error, onSubmit, onClose, children }: Props) {
  const common = useTranslations("common");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => dialog.current?.showModal(), []);

  function close() {
    dialog.current?.close(); // возвращает фокус на кнопку, которая открыла окно
    onClose(); // событие close приходит с задержкой, и быстрый следующий клик терялся
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onSubmit()) close();
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={onClose}>
      <form method="post" onSubmit={submit} autoComplete="off" noValidate>
        <header>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className={styles.close} aria-label={common("close")} onClick={close}>
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className={styles.fields}>
          <FormError>{error}</FormError>
          {children}
        </div>
        <footer>
          <button type="button" className="button" onClick={close}>{cancelLabel ?? common("cancel")}</button>
          <button className="button primary" disabled={pending}>{pending ? common("saving") : submitLabel}</button>
        </footer>
      </form>
    </dialog>
  );
}
