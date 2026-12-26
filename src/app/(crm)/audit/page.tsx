import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { auditName } from "@/components/audit-name";
import { formatDateTime, formatNumber, formatSigned } from "@/components/format";
import layout from "@/components/page.module.css";
import { Pager } from "@/components/pager";
import { Scene } from "@/components/scene";
import { listAudit } from "@/server/audit/service";
import { getDb } from "@/server/db/client";
import { requireAdmin } from "@/server/page";
import styles from "./audit.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("audit"))("title") });

type Props = { searchParams: Promise<{ page?: string }> };

export default async function AuditPage({ searchParams }: Props) {
  const actor = await requireAdmin();
  const requested = Math.max(1, Number.parseInt((await searchParams).page ?? "1", 10) || 1);
  const [t, { items, page, pages }] = await Promise.all([
    getTranslations(),
    getDb().then((db) => listAudit(db, actor, { page: requested })),
  ]);

  function describe(field: string, value: unknown) {
    if (field === "access") return t(`employees.access.${value as "admin"}`);
    if (field === "status") return t(`employees.status.${value as "active"}`);
    if (field === "recordStatus") return t(`audit.recordStatus.${value as "active"}`);
    if (field === "reason") return t(`inventory.reasons.${value as "other"}`);
    if (field === "reportFilter") return t(`finance.${value as "filters.all"}`);
    if (field === "onHandDelta" || field === "bonusDelta") return formatSigned(Number(value));
    if (typeof value === "boolean") return t(value ? "common.yes" : "common.no");
    return typeof value === "number" ? formatNumber(value) : String(value);
  }

  return (
    <>
      <header className={layout.heading}>
        <Scene name="audit" />
        <h1>{t("audit.title")}</h1>
        <p>{t("audit.intro")}</p>
      </header>
      {items.length === 0 ? (
        <p>{t("audit.empty")}</p>
      ) : (
        <ol className={styles.list}>
          {items.map((item) => (
            <li key={item.id}>
              <time dateTime={item.createdAt.toISOString()}>{formatDateTime(item.createdAt)}</time>
              <div>
                <p className={item.action === "login_failed" ? styles.warning : styles.action}>
                  {t(`audit.actions.${item.action as "login"}`)}
                </p>
                <p>{auditName(t, item)}</p>
                {item.after && (
                  <ul className={styles.changes}>
                    {Object.entries(item.after).map(([field, value]) => (
                      <li key={field}>
                        {t(`audit.fields.${field as "login"}`)}:{" "}
                        {item.before && <del>{describe(field, item.before[field])}</del>} {describe(field, value)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className={styles.actor}>
                {item.actorName ?? t("audit.system")}
                {item.ip && <small>{item.ip}</small>}
              </p>
            </li>
          ))}
        </ol>
      )}
      <Pager path="/audit" page={page} pages={pages} byTime />
    </>
  );
}
