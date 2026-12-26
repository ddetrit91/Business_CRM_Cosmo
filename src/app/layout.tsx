import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { THEME_COOKIE, toTheme } from "@/i18n/config";
import { currentDesign, currentMenu } from "@/i18n/design";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Cosmetology CRM", template: "%s | Cosmetology CRM" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#321539" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = toTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang={await getLocale()} data-theme={theme} data-design={await currentDesign()} data-menu={await currentMenu()} className={fontVariables}>
      <body>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
