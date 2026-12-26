import type { ReactNode } from "react";
import { requireCourier } from "@/server/page";
import styles from "./courier.module.css";
import { OutboxProvider } from "./outbox";

export default async function CourierLayout({ children }: { children: ReactNode }) {
  const actor = await requireCourier();
  return (
    <div className={styles.screen}>
      <OutboxProvider employeeId={actor.id}>{children}</OutboxProvider>
    </div>
  );
}
