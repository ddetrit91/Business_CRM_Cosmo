"use client";

import { useTranslations } from "next-intl";
import { Drawer } from "@/components/drawer";
import { PasswordField, SelectField, TextField } from "@/components/fields";
import { formatNumber, formatPhone } from "@/components/format";
import { useForm } from "@/components/use-form";
import type { Access, EmployeeView } from "@/server/employees/service";
import type { EmployeeRow } from "./employees-screen";

type Props = {
  employee: EmployeeRow | null;
  isSelf: boolean;
  /** Кому можно передать клиентов этого сотрудника. */
  successors: { id: string; fullName: string }[];
  /** Кому можно передать его доставки. */
  couriers: { id: string; fullName: string }[];
  onClose: () => void;
  onSaved: (name: string) => void;
};

const ACCESS: Access[] = ["manager", "courier", "admin"];
// Без похожих символов (0/O, 1/l), чтобы пароль можно было продиктовать.
const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";

function generatePassword() {
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  let password = "";
  while (password.length < 14) {
    const [byte = 255] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < limit) password += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
  }
  return password;
}

export function EmployeeDialog({ employee, isSelf, successors, couriers, onClose, onSaved }: Props) {
  const t = useTranslations("employees");
  const common = useTranslations("common");
  const { form, set, bind, send, pending, error, fieldErrors } = useForm({
    fullName: employee?.fullName ?? "",
    position: employee?.position ?? "",
    phone: employee?.phone ? formatPhone(employee.phone) : "",
    login: employee?.login ?? "",
    password: "",
    access: employee?.access ?? ("manager" as Access),
    status: employee?.status ?? ("active" as "active" | "blocked"),
    transferClientsTo: "",
    transferDeliveriesTo: "",
  });
  const losesClients = form.status === "blocked" || form.access === "courier";
  // Ошибка сервера важнее числа на экране: клиент мог появиться, пока форма открыта.
  const mustTransfer = employee && losesClients && (employee.clientCount > 0 || Boolean(fieldErrors.transferClientsTo));

  const stopsDriving = employee?.access === "courier" && (form.status === "blocked" || form.access !== "courier");
  const mustReassign = stopsDriving && (employee.load.assigned > 0 || Boolean(fieldErrors.transferDeliveriesTo));

  async function submit() {
    const { password, transferClientsTo, transferDeliveriesTo, ...data } = form;
    const body = {
      ...data,
      ...((!employee || password) && { password }),
      ...(mustTransfer && transferClientsTo && { transferClientsTo }),
      ...(mustReassign && transferDeliveriesTo && { transferDeliveriesTo }),
    };
    const saved = await send<EmployeeView>(employee ? `/employees/${employee.id}` : "/employees", employee ? "PATCH" : "POST", body);
    if (saved) onSaved(saved.fullName);
    return saved !== null;
  }

  return (
    <Drawer
      title={t(employee ? "editTitle" : "addTitle")}
      submitLabel={employee ? common("save") : t("create")}
      pending={pending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label={t("fields.fullName")} autoFocus {...bind("fullName")} />
      <TextField label={t("fields.position")} hint={t("positionHint")} {...bind("position")} />
      <TextField label={t("fields.phone")} type="tel" {...bind("phone")} />
      <TextField label={t("fields.login")} hint={t("loginHint")} autoCapitalize="none" spellCheck={false} {...bind("login")} />
      {isSelf ? (
        <p>{t("ownPasswordHint")}</p>
      ) : (
        <PasswordField
          label={t(employee ? "newPassword" : "fields.password")}
          hint={t(employee ? "newPasswordHint" : "passwordHint")}
          autoComplete="new-password"
          action={
            <button type="button" className="button" onClick={() => set({ password: generatePassword() })}>
              {t("generate")}
            </button>
          }
          {...bind("password")}
        />
      )}
      <SelectField label={t("fields.access")} hint={t(`accessHint.${form.access}`)} {...bind("access")}>
        {ACCESS.map((access) => (
          <option key={access} value={access}>{t(`access.${access}`)}</option>
        ))}
      </SelectField>
      <SelectField
        label={t("fields.status")}
        hint={form.status === "blocked" ? t("blockHint") : undefined}
        {...bind("status")}
      >
        <option value="active">{t("status.active")}</option>
        <option value="blocked">{t("status.blocked")}</option>
      </SelectField>
      {mustTransfer && (
        <SelectField
          label={t("transferTo", { count: employee.clientCount })}
          hint={t("transferHint")}
          {...bind("transferClientsTo")}
        >
          <option value="">{t("choose")}</option>
          {successors.map((person) => (
            <option key={person.id} value={person.id}>{person.fullName}</option>
          ))}
        </SelectField>
      )}
      {mustReassign && (
        <SelectField hint={couriers.length === 0 ? t("noOtherCouriers") : t("transferDeliveriesHint")} label={t("transferDeliveriesTo", { count: employee.load.assigned })} {...bind("transferDeliveriesTo")}>
          <option value="">{t("chooseCourier")}</option>
          {couriers.map((person) => (
            <option key={person.id} value={person.id}>{person.fullName}</option>
          ))}
        </SelectField>
      )}
      {stopsDriving && (employee.load.withGoods > 0 || employee.load.cash > 0) && (
        <p>{t("courierHolds", { count: employee.load.withGoods, cash: formatNumber(employee.load.cash) })}</p>
      )}
    </Drawer>
  );
}
