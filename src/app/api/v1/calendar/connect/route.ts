import { CALENDAR_STATE_COOKIE } from "@/server/calendar/cookie";
import { startConnection } from "@/server/calendar/service";
import { cookie, privateRoute, withCookies } from "@/server/http";

export const POST = privateRoute(async ({ actor }) => {
  const { state, url } = startConnection(actor);
  return withCookies(Response.json({ url }), cookie(CALENDAR_STATE_COOKIE, state, { maxAge: 600, httpOnly: true }));
});
