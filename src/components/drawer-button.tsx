"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useToast } from "./toast";

type Props = { label: string; icon?: ReactNode; className?: string; iconOnly?: boolean; children: (close: () => void) => ReactNode };

/** Кнопка, которая открывает панель. Перед действием панель показывает, что изменится. */
export function DrawerButton({ label, icon, className = "button", iconOnly, children }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined} onClick={() => setIsOpen(true)}>
        {icon} {!iconOnly && label}
      </button>
      {isOpen && children(() => setIsOpen(false))}
    </>
  );
}

/** Общее окончание всех действий: сообщение, свежие данные и закрытая панель. */
export function useFinish() {
  const router = useRouter();
  const toast = useToast();
  return (saved: unknown, message: string) => {
    if (!saved) return false;
    toast(message);
    router.refresh();
    return true;
  };
}
