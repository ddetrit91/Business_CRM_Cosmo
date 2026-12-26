"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import styles from "./toast.module.css";

const ToastContext = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

/** Сообщение о результате внизу экрана. Переживает переход на другую страницу. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState({ text: "", id: 0 });
  const show = useCallback((text: string) => setToast((current) => ({ text, id: current.id + 1 })), []);

  useEffect(() => {
    if (!toast.text) return;
    const timer = setTimeout(() => setToast((current) => ({ ...current, text: "" })), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext value={show}>
      {children}
      <div role="status" className={styles.slot}>
        {toast.text && <p key={toast.id} className={styles.toast}>{toast.text}</p>}
      </div>
    </ToastContext>
  );
}
