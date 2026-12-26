import { LOCALE_COOKIE, toLocale } from "@/i18n/config";
import { privateRoute, readCookie } from "@/server/http";
import { exportReport } from "@/server/reports/service";

/** Отчёт файлом Excel. Параметры те же, что у страницы с этим отчётом. */
export const GET = privateRoute(async ({ req, db, actor, params }) => {
  const query = Object.fromEntries(new URL(req.url).searchParams);
  const { file, fileName } = await exportReport(db, actor, params.name ?? "", query, toLocale(readCookie(req, LOCALE_COOKIE)));
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="report.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
});
