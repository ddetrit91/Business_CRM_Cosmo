import { toLocale, toTheme } from "@/i18n/config";
import { login, loginInput } from "@/server/auth/service";
import { cookie, publicRoute, readBody, SESSION_COOKIE, withCookies } from "@/server/http";
import { preferenceCookies, preferencesInput, savePreferences } from "@/server/preferences";

export const POST = publicRoute(async ({ req, db, ip }) => {
  const { locale, theme, ...credentials } = await readBody(req, loginInput.extend(preferencesInput.shape));
  const { token, expiresAt, employee } = await login(db, credentials, ip);
  // Выбор на странице входа важнее сохранённого раньше.
  await savePreferences(db, employee, { locale, theme });
  const maxAge = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
  return withCookies(
    Response.json({ mustChangePassword: employee.mustChangePassword }),
    cookie(SESSION_COOKIE, token, { maxAge, httpOnly: true }),
    ...preferenceCookies({ locale: locale ?? toLocale(employee.locale), theme: theme ?? toTheme(employee.theme) }),
  );
});
