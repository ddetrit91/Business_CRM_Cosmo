"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Drawer } from "@/components/drawer";
import { SelectField } from "@/components/fields";
import { useToast } from "@/components/toast";
import { useForm } from "@/components/use-form";
import type { Owner } from "../client-button";

type Props = { clientId: string; owners: Owner[] };

export function TransferButton(props: Props) {
  const t = useTranslations("clients");
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button type="button" className="button" onClick={() => setIsOpen(true)}>{t("transfer")}</button>
      {isOpen && <TransferDrawer {...props} onClose={() => setIsOpen(false)} />}
    </>
  );
}

function TransferDrawer({ clientId, owners, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations("clients");
  const router = useRouter();
  const toast = useToast();
  const { form, bind, send, pending, error } = useForm({ ownerId: "" });

  async function submit() {
    const saved = await send<{ ownerName: string }>(`/clients/${clientId}/transfer`, "POST", form);
    if (!saved) return false;
    toast(t("transferred", { name: saved.ownerName }));
    router.refresh();
    return true;
  }

  return (
    <Drawer title={t("transferTitle")} submitLabel={t("transferSubmit")} pending={pending} error={error} onSubmit={submit} onClose={onClose}>
      <SelectField label={t("owner")} hint={t("transferHint")} autoFocus {...bind("ownerId")}>
        <option value="">{t("chooseOwner")}</option>
        {owners.map((owner) => (
          <option key={owner.id} value={owner.id}>{owner.fullName}</option>
        ))}
      </SelectField>
    </Drawer>
  );
}
