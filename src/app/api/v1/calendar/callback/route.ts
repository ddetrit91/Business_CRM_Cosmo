import { timingSafeEqual } from "node:crypto";
import { appUrl } from "@/server/app-url";
import { CALENDAR_STATE_COOKIE } from "@/server/calendar/cookie";
import { finishConnection } from "@/server/calendar/service";
import { logError } from "@/server/errors";
import { cookie, privateRoute, readCookie, withCookies } from "@/server/http";

const isSame = (first: string, second: string) => first.length === second.length && timingSafeEqual(Buffer.from(first), Buffer.from(second));

/** Сюда Google возвращает администратора после входа. */
export const GET = privateRoute(async ({ req, db, actor }) => {
  const params = new URL(req.url).searchParams;
  const [state, code, expected] = [params.get("state") ?? "", params.get("code"), readCookie(req, CALENDAR_STATE_COOKIE) ?? ""];
  let result = "failed";
  // Ссылка с чужим state могла бы незаметно подключить календарь постороннего.
  if (code && expected && isSame(state, expected)) {
    try {
      await finishConnection(db, actor, code);
      result = "connected";
    } catch (error) {
      logError("calendar/connect", error);
    }
  }
  return withCookies(new Response(null, { status: 303, headers: { Location: appUrl(`/settings?calendar=${result}`) } }), cookie(CALENDAR_STATE_COOKIE, "", { maxAge: 0, httpOnly: true }));
});
