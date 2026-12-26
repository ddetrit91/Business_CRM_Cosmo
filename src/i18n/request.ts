import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";
import { LOCALE_COOKIE, MESSAGES, TIME_ZONE, toLocale } from "./config";

export default getRequestConfig(async ({ locale: asked }) => {
  // Страница для клиента просит язык сама: он приходит в ссылке, а не в настройках сотрудника.
  const locale = toLocale(asked ?? (await cookies()).get(LOCALE_COOKIE)?.value);
  return { locale, messages: MESSAGES[locale], timeZone: TIME_ZONE };
});
