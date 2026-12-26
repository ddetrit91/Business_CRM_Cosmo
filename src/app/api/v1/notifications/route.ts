import { privateRoute, readQuery } from "@/server/http";
import { runChecksIfDue } from "@/server/notifications/checks";
import { logError } from "@/server/errors";
import { listNotifications, notificationFilter } from "@/server/notifications/service";
import { sendMorningSummary } from "@/server/summary/service";

/** Колокольчик спрашивает этот адрес раз в полминуты. Заодно раз в час проверяются сроки, долги и напоминания, а утром собирается сводка. */
export const GET = privateRoute(async ({ req, db, actor }) => {
  await runChecksIfDue(db);
  // Сбой сводки не должен оставить человека без уведомлений.
  await sendMorningSummary(db).catch((error: unknown) => logError("summary", error));
  return Response.json(await listNotifications(db, actor, readQuery(req, notificationFilter)));
});
