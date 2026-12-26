"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { CheckField, NumberField, SelectField, TextAreaField, TextField, toNumber } from "@/components/fields";
import { formatPhone } from "@/components/format";
import { LOCALE_NAMES } from "@/components/locale-names";
import type { Point } from "@/components/map/map-view";
import { PointField } from "@/components/map/point-field";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import { LOCALES } from "@/i18n/config";
import type { ClientCard } from "@/server/clients/service";
import styles from "./clients.module.css";

export type Owner = { id: string; fullName: string };
type Props = {
  client?: ClientCard;
  /** Только для администратора: он выбирает ответственного и лимит долга. */
  owners: Owner[] | null;
  currentId: string;
};

export function ClientButton(props: Props) {
  const t = useTranslations();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className={props.client ? "button" : "button primary"} onClick={() => setIsOpen(true)}>
        {props.client ? <Pencil size={18} aria-hidden /> : <Plus size={18} aria-hidden />} {t(props.client ? "common.edit" : "clients.add")}
      </button>
      {isOpen && <ClientDrawer {...props} onClose={() => setIsOpen(false)} />}
    </>
  );
}

type Address = { label: string; address: string; landmark: string; point: Point | null; isMain: boolean };
const newAddress: Address = { label: "", address: "", landmark: "", point: null, isMain: false };

function ClientDrawer({ client, owners, currentId, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations("clients");
  const common = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { form, set, bind, send, pending, error, fieldErrors, clearErrors } = useForm({
    fullName: client?.fullName ?? "",
    phone: client ? formatPhone(client.phone) : "",
    extraPhone: client?.extraPhone ? formatPhone(client.extraPhone) : "",
    messenger: client?.messenger ?? "",
    specialization: client?.specialization ?? "",
    salon: client?.salon ?? "",
    language: client?.language ?? locale,
    notes: client?.notes ?? "",
    nextContactOn: client?.nextContactOn ?? "",
    ownerId: currentId,
    creditLimit: String(client?.creditLimit ?? 0),
    addresses: (client?.addresses ?? []).map((item): Address => ({ label: item.label, address: item.address, landmark: item.landmark ?? "", point: item.point, isMain: item.isMain })),
  });

  const changeAddress = (index: number, change: Partial<Address>) =>
    set({
      addresses: form.addresses.map((item, position) => {
        if (position === index) return { ...item, ...change };
        return change.isMain ? { ...item, isMain: false } : item;
      }),
    });

  async function submit() {
    const { ownerId, creditLimit, ...data } = form;
    const body = {
      ...data,
      ...(owners && { creditLimit: toNumber(creditLimit) }),
      ...(owners && !client && { ownerId }),
    };
    const saved = await send<{ id: string; fullName: string }>(client ? `/clients/${client.id}` : "/clients", client ? "PATCH" : "POST", body);
    if (!saved) return false;
    toast(client ? common("saved") : t("created", { name: saved.fullName }));
    if (client) router.refresh();
    else router.push(`/clients/${saved.id}`);
    return true;
  }

  return (
    <Drawer
      title={t(client ? "editTitle" : "addTitle")}
      submitLabel={client ? common("save") : t("add")}
      pending={pending}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label={t("fields.fullName")} autoFocus {...bind("fullName")} />
      <TextField label={t("fields.phone")} hint={t("phoneHint")} type="tel" {...bind("phone")} />
      <TextField label={t("fields.extraPhone")} type="tel" {...bind("extraPhone")} />
      <TextField label={t("fields.messenger")} autoCapitalize="none" spellCheck={false} {...bind("messenger")} />
      <TextField label={t("fields.specialization")} hint={t("specializationHint")} {...bind("specialization")} />
      <TextField label={t("fields.salon")} {...bind("salon")} />
      <SelectField label={t("fields.language")} {...bind("language")}>
        {LOCALES.map((value) => (
          <option key={value} value={value}>{LOCALE_NAMES[value]}</option>
        ))}
      </SelectField>
      <TextField label={t("fields.nextContactOn")} type="date" {...bind("nextContactOn")} />
      <TextAreaField label={t("fields.notes")} {...bind("notes")} />
      {owners && !client && (
        <SelectField label={t("fields.owner")} {...bind("ownerId")}>
          {owners.map((owner) => (
            <option key={owner.id} value={owner.id}>{owner.fullName}</option>
          ))}
        </SelectField>
      )}
      {owners && (
        <NumberField label={t("fields.creditLimit")} hint={t("creditLimitHint")} {...bind("creditLimit")} onChange={(creditLimit) => set({ creditLimit })} />
      )}

      <h3>{t("addresses")}</h3>
      {form.addresses.map((item, index) => {
        const field = (name: "label" | "address" | "landmark") => ({
          value: item[name],
          error: fieldErrors[`addresses.${index}.${name}`],
          onChange: (event: { target: { value: string } }) => changeAddress(index, { [name]: event.target.value, ...(name === "address" && { point: null }) }),
        });
        return (
          <fieldset key={index} className={styles.address}>
            <legend>{t("addressNumber", { number: index + 1 })}</legend>
            <TextField label={t("addressLabel")} hint={t("addressLabelHint")} {...field("label")} />
            <TextField label={t("address")} {...field("address")} />
            <TextField label={t("landmark")} {...field("landmark")} />
            <PointField value={item.point} error={fieldErrors[`addresses.${index}.point`]} onChange={(point) => changeAddress(index, { point })} />
            <CheckField label={t("mainAddress")} checked={item.isMain} onChange={(isMain) => changeAddress(index, { isMain })} />
            <button type="button" className="button" onClick={() => {
                set({ addresses: form.addresses.filter((_, position) => position !== index) });
                clearErrors();
              }}
            >
              <Trash2 size={18} aria-hidden /> {t("removeAddress")}
            </button>
          </fieldset>
        );
      })}
      <button
        type="button"
        className="button"
        onClick={() => set({ addresses: [...form.addresses, { ...newAddress, isMain: form.addresses.length === 0 }] })}
      >
        <Plus size={18} aria-hidden /> {t("addAddress")}
      </button>
    </Drawer>
  );
}
