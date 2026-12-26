"use client";

import { PackageCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { DrawerButton } from "@/components/drawer-button";
import { AcceptDrawer } from "./drawers";

export function AcceptButton({ deliveryId }: { deliveryId: string }) {
  const t = useTranslations("delivery");
  return (
    <DrawerButton label={t("accept")} icon={<PackageCheck size={18} aria-hidden />}>
      {(close) => <AcceptDrawer deliveryId={deliveryId} onClose={close} />}
    </DrawerButton>
  );
}
