"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { SelectField, TextField } from "@/components/fields";
import table from "@/components/table.module.css";
import styles from "./deliveries.module.css";
import type { Person } from "./drawers";

type Props = { day: string; today: string; previous: string; next: string; courier?: string; couriers: Person[] };

/** День и курьер хранятся в адресе страницы, как и фильтры в списках. */
export function DayPicker({ day, today, previous, next, courier = "", couriers }: Props) {
  const t = useTranslations("delivery");
  const common = useTranslations("common");
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();

  function open(change: Record<string, string>) {
    const params = new URLSearchParams(window.location.search);
    for (const [name, value] of Object.entries(change)) {
      if (value) params.set(name, value);
      else params.delete(name);
    }
    startTransition(() => router.replace(`${pathname}?${params}`, { scroll: false }));
  }

  return (
    <div data-guide="day" className={styles.picker} aria-busy={isPending}>
      <button type="button" className={table.icon} aria-label={t("previousDay")} title={t("previousDay")} onClick={() => open({ day: previous })}>
        <ChevronLeft size={22} aria-hidden />
      </button>
      <TextField label={t("day")} type="date" value={day} onChange={(event) => event.target.value && open({ day: event.target.value })} />
      <button type="button" className={table.icon} aria-label={t("nextDay")} title={t("nextDay")} onClick={() => open({ day: next })}>
        <ChevronRight size={22} aria-hidden />
      </button>
      {day !== today && (
        <button type="button" className="button" onClick={() => open({ day: "" })}>{t("today")}</button>
      )}
      <SelectField label={t("courier")} value={courier} onChange={(event) => open({ courier: event.target.value })}>
        <option value="">{common("all")}</option>
        {couriers.map((person) => (
          <option key={person.id} value={person.id}>{person.fullName}</option>
        ))}
      </SelectField>
    </div>
  );
}
