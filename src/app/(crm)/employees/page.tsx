import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { formatDateTime } from "@/components/format";
import { getDb } from "@/server/db/client";
import { listEmployees } from "@/server/employees/service";
import { requireAdmin } from "@/server/page";
import { EmployeesScreen } from "./employees-screen";

export const generateMetadata = async (): Promise<Metadata> => ({ title: (await getTranslations("employees"))("title") });

export default async function EmployeesPage() {
  const actor = await requireAdmin();
  const employees = await listEmployees(await getDb(), actor);
  return (
    <EmployeesScreen
      currentId={actor.id}
      employees={employees.map(({ lastLoginAt, createdAt: _, ...employee }) => ({
        ...employee,
        lastLogin: lastLoginAt && formatDateTime(lastLoginAt),
      }))}
    />
  );
}
