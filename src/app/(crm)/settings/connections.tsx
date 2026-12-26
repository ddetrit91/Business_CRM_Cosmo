import { CircleCheck, CircleDashed } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Fragment } from "react";
import type { Connection } from "@/server/settings/connections";
import { CalendarButtons } from "./calendar-buttons";
import styles from "./settings.module.css";

/** Внешние сервисы. Ключи вводят в .env, поэтому здесь видно только, хватает ли их. */
export async function Connections({ items, calendarResult }: { items: Connection[]; calendarResult?: string }) {
  const t = await getTranslations("connections");
  return (
    <section className={styles.connections} id="connections">
      <h2>{t("title")}</h2>
      <p>{t("intro")}</p>
      {calendarResult === "failed" && <p role="alert" className={styles.failed}>{t("google.failed")}</p>}
      <ul>
        {items.map(({ name, state, missing, title, isService }) => (
          <li key={name}>
            {state === "ready" ? <CircleCheck size={22} className={styles.ready} aria-hidden /> : <CircleDashed size={22} aria-hidden />}
            <div>
              <h3>{t(`${name}.title`)}</h3>
              <p>{state === "waiting" ? t("google.waiting") : state === "revoked" ? t("google.revoked") : t(`${name}.${state}`)}</p>
              {title && <p>{t("google.calendar", { title })}</p>}
              {missing.length > 0 && (
                <p>
                  {t("missing")}{" "}
                  {missing.map((key, index) => (
                    <Fragment key={key}>
                      {index > 0 && ", "}
                      <code>{key}</code>
                    </Fragment>
                  ))}
                </p>
              )}
              {name === "google" && state !== "off" && !isService && <CalendarButtons isConnected={state === "ready"} />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
