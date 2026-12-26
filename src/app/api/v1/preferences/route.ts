import { publicRoute, readBody, withCookies } from "@/server/http";
import { preferenceCookies, preferencesInput, savePreferences } from "@/server/preferences";

/** Язык и тема доступны и на странице входа, поэтому вход не обязателен. */
export const PATCH = publicRoute(async ({ req, db, actor }) => {
  const input = await readBody(req, preferencesInput);
  await savePreferences(db, actor, input);
  return withCookies(new Response(null, { status: 204 }), ...preferenceCookies(input));
});
