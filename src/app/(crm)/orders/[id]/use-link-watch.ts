"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { callApi } from "@/components/api";
import { NOTICES_EVENT } from "@/components/bell";
import type { OrderCard } from "@/server/orders/queries";

type PaymentLink = OrderCard["online"]["links"][number];

const OFTEN = 5_000;
const RARELY = 30_000;
/** Первые минуты клиент обычно и платит. Дальше незачем часто спрашивать платёжную систему. */
const OFTEN_FOR = 10 * 60_000;

/** Пока ссылка ждёт оплату, открытый заказ сам узнаёт о ней: спрашивает раз в несколько секунд и сразу при возвращении на вкладку. */
export function useLinkWatch(link: PaymentLink | undefined, isOn: boolean) {
  const router = useRouter();
  const id = isOn ? link?.id : undefined;
  const status = link?.status;
  const problem = link?.problem;

  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout>;
    let isStopped = false;
    let isAsking = false;
    let since = Date.now();

    const plan = () => {
      clearTimeout(timer);
      if (!isStopped) timer = setTimeout(ask, Date.now() - since < OFTEN_FOR ? OFTEN : RARELY);
    };
    const ask = async () => {
      if (document.hidden || isAsking) return;
      isAsking = true;
      const result = await callApi<PaymentLink>(`/payment-links/${id}/refresh`, "POST", {}, "");
      isAsking = false;
      if (isStopped) return;
      if (result.ok && (result.data.status !== status || result.data.problem !== problem)) {
        router.refresh();
        // Сообщение об оплате всплывает сразу, а не при следующей проверке уведомлений.
        window.dispatchEvent(new Event(NOTICES_EVENT));
      }
      plan();
    };
    const onReturn = () => {
      if (document.hidden) return clearTimeout(timer);
      since = Date.now();
      void ask();
    };

    plan();
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      isStopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [id, status, problem, router]);
}
