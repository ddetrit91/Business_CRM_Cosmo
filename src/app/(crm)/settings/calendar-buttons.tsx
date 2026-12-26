"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { callApi } from "@/components/api";
import { useToast } from "@/components/toast";

/** Подключение уводит на страницу Google, отключение удаляет ключи доступа из CRM. */
export function CalendarButtons({ isConnected }: { isConnected: boolean }) {
  const t = useTranslations("connections.google");
  const common = useTranslations("common");
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [isAsking, setIsAsking] = useState(false);

  async function connect() {
    setPending(true);
    const result = await callApi<{ url: string }>("/calendar/connect", "POST", {}, common("networkError"));
    if (result.ok) return window.location.assign(result.data.url);
    setPending(false);
    toast(result.error.message);
  }
  async function disconnect() {
    if (!isAsking) return setIsAsking(true);
    setPending(true);
    const result = await callApi<{ isRevokedAtGoogle: boolean }>("/calendar/disconnect", "POST", {}, common("networkError"));
    setPending(false);
    setIsAsking(false);
    toast(result.ok ? t(result.data.isRevokedAtGoogle ? "disconnected" : "disconnectedHere") : result.error.message);
    router.refresh();
  }
  return (
    <button type="button" className="button" disabled={pending} onClick={isConnected ? disconnect : connect}>
      {isAsking ? common("confirm") : t(isConnected ? "disconnect" : "connect")}
    </button>
  );
}
