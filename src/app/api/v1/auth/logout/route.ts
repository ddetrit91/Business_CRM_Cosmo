import { logout } from "@/server/auth/service";
import { cookie, publicRoute, SESSION_COOKIE, withCookies } from "@/server/http";

export const POST = publicRoute(async ({ db, token }) => {
  await logout(db, token);
  return withCookies(new Response(null, { status: 204 }), cookie(SESSION_COOKIE, "", { maxAge: 0, httpOnly: true }));
});
