"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { SelectField, TextField } from "@/components/fields";
import page from "@/components/page.module.css";
import { Empty, Scene } from "@/components/scene";
import styles from "@/components/table.module.css";
import { useToast } from "@/components/toast";
import type { EmployeeView } from "@/server/employees/service";
import { EmployeeDialog } from "./employee-dialog";

export type EmployeeRow = Omit<EmployeeView, "lastLoginAt" | "createdAt"> & { lastLogin: string | null; clientCount: number; load: { assigned: number; withGoods: number; cash: number } };
type StatusFilter = "all" | EmployeeRow["status"];

export function EmployeesScreen({ employees, currentId }: { employees: EmployeeRow[]; currentId: string }) {
  const t = useTranslations("employees");
  const common = useTranslations("common");
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [editing, setEditing] = useState<EmployeeRow | "new" | null>(null);
  const toast = useToast();

  const needle = query.trim().toLowerCase();
  const visible = employees.filter(
    (employee) =>
      (status === "all" || employee.status === status) &&
      [employee.fullName, employee.position, employee.login].some((value) => value.toLowerCase().includes(needle)),
  );

  function onSaved(name: string) {
    toast(t(editing === "new" ? "created" : "updated", { name }));
    router.refresh();
  }

  return (
    <>
      <header className={page.header}>
        <Scene name="employees" />
        <h1>{t("title")}</h1>
        <button type="button" className="button primary" onClick={() => setEditing("new")}>
          <Plus size={18} aria-hidden /> {t("add")}
        </button>
      </header>

      <div className={page.filters}>
        <TextField label={t("search")} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        <SelectField label={t("filter")} value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)}>
          <option value="all">{t("all")}</option>
          <option value="active">{t("status.active")}</option>
          <option value="blocked">{t("status.blocked")}</option>
        </SelectField>
      </div>

      {visible.length === 0 ? (
        <Empty scene="nothing">{t("empty")}</Empty>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t("columns.name")}</th>
              <th scope="col">{t("columns.position")}</th>
              <th scope="col">{t("columns.access")}</th>
              <th scope="col">{t("columns.status")}</th>
              <th scope="col">{t("columns.lastLogin")}</th>
              <th scope="col"><span className={styles.hidden}>{t("edit")}</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((employee) => (
              <tr key={employee.id}>
                <th scope="row">
                  {employee.fullName}
                  <small>
                    {employee.login}
                    {employee.id === currentId && ` (${t("you")})`}
                  </small>
                </th>
                <td data-label={t("columns.position")}>{employee.position}</td>
                <td data-label={t("columns.access")}>
                  <span>{t(`access.${employee.access}`)}</span>
                  {employee.clientCount > 0 && <small>{t("clientCount", { count: employee.clientCount })}</small>}
                </td>
                <td data-label={t("columns.status")}>
                  <span className={employee.status === "active" ? styles.good : styles.bad}>{t(`status.${employee.status}`)}</span>
                  {employee.mustChangePassword && <small>{t("temporaryPassword")}</small>}
                </td>
                <td data-label={t("columns.lastLogin")} className={styles.number}>{employee.lastLogin ?? common("never")}</td>
                <td className={styles.actions}>
                  <button
                    type="button"
                    className={styles.icon}
                    aria-label={t("editNamed", { name: employee.fullName })}
                    title={t("edit")}
                    onClick={() => setEditing(employee)}
                  >
                    <Pencil size={18} aria-hidden />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {editing && (
        <EmployeeDialog
          employee={editing === "new" ? null : editing}
          isSelf={editing !== "new" && editing.id === currentId}
          couriers={employees.filter((person) => person.access === "courier" && person.status === "active" && person.id !== (editing === "new" ? null : editing.id))}
          successors={employees.filter(
            (person) => person.status === "active" && person.access !== "courier" && (editing === "new" || person.id !== editing.id),
          )}
          onClose={() => setEditing(null)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}
