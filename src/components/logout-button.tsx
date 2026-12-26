"use client";

import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { callApi } from "./api";

export function LogoutButton({ className = "button" }: { className?: string }) {
  const t = useTranslations("nav");
  const common = useTranslations("common");
  const [error, setError] = useState("");

  async function logout() {
    const result = await callApi("/auth/logout", "POST", {}, common("networkError"));
    if (result.ok) window.location.assign("/login");
    else setError(result.error.message);
  }

  return (
    <>
      <button type="button" className={className} title={t("logout")} onClick={logout}>
        <LogOut size={18} aria-hidden /> <span>{t("logout")}</span>
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
