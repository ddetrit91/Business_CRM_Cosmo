import { GET as getSearch } from "@/app/api/v1/search/route";
import { POST as postCalendarEvent } from "@/app/api/v1/calendar/events/route";
import { POST as postCalendarOff } from "@/app/api/v1/calendar/disconnect/route";
import { POST as postQuestion } from "@/app/api/v1/assistant/messages/route";
import { GET as getConversations } from "@/app/api/v1/assistant/conversations/route";
import { GET as getConversation } from "@/app/api/v1/assistant/conversations/[id]/route";
import { POST as postLink } from "@/app/api/v1/orders/[id]/payment-links/route";
import { POST as postLinkClose } from "@/app/api/v1/payment-links/[id]/close/route";
import { POST as postLinkRefresh } from "@/app/api/v1/payment-links/[id]/refresh/route";
import { PATCH as patchEmployee } from "@/app/api/v1/employees/[id]/route";
import { GET as getEmployees, POST as postEmployee } from "@/app/api/v1/employees/route";
import { GET as getAudit } from "@/app/api/v1/audit/route";
import { POST as postLogin } from "@/app/api/v1/auth/login/route";
import { POST as postLogout } from "@/app/api/v1/auth/logout/route";
import { POST as postPassword } from "@/app/api/v1/me/password/route";
import { GET as getMe } from "@/app/api/v1/me/route";
import { PATCH as patchPreferences } from "@/app/api/v1/preferences/route";
import { hashPassword } from "@/server/auth/password";
import { openPglite, setConnection } from "@/server/db/client";
import { employees, jobRuns } from "@/server/db/schema";

import * as category from "@/app/api/v1/categories/[id]/route";
import * as categories from "@/app/api/v1/categories/route";
import * as client from "@/app/api/v1/clients/[id]/route";
import { POST as postTransfer } from "@/app/api/v1/clients/[id]/transfer/route";
import * as clients from "@/app/api/v1/clients/route";
import * as image from "@/app/api/v1/product-images/[id]/route";
import { POST as postImage } from "@/app/api/v1/products/[id]/images/route";
import { GET as getMovements } from "@/app/api/v1/products/[id]/movements/route";
import * as product from "@/app/api/v1/products/[id]/route";
import * as products from "@/app/api/v1/products/route";
import { POST as postHandover } from "@/app/api/v1/cash-handovers/route";
import { POST as postBonus } from "@/app/api/v1/clients/[id]/bonuses/adjust/route";
import { GET as getBonuses } from "@/app/api/v1/clients/[id]/bonuses/route";
import { GET as getClientOrders } from "@/app/api/v1/clients/[id]/orders/route";
import { GET as getClientTransactions } from "@/app/api/v1/clients/[id]/transactions/route";
import { POST as postAcceptReturn } from "@/app/api/v1/deliveries/[id]/accept-return/route";
import { POST as postComplete } from "@/app/api/v1/deliveries/[id]/complete/route";
import { POST as postFail } from "@/app/api/v1/deliveries/[id]/fail/route";
import { POST as postDeliveryPhoto } from "@/app/api/v1/deliveries/[id]/photos/route";
import * as delivery from "@/app/api/v1/deliveries/[id]/route";
import * as deliveries from "@/app/api/v1/deliveries/route";
import { GET as getDeliveryPhoto } from "@/app/api/v1/delivery-photos/[id]/route";
import { GET as getDebts } from "@/app/api/v1/finance/debts/route";
import { GET as getSummary } from "@/app/api/v1/finance/summary/route";
import { POST as postReverse } from "@/app/api/v1/finance/transactions/[id]/reverse/route";
import { GET as getTransactions } from "@/app/api/v1/finance/transactions/route";
import { POST as postCancel } from "@/app/api/v1/orders/[id]/cancel/route";
import { POST as postConfirm } from "@/app/api/v1/orders/[id]/confirm/route";
import { POST as postPack } from "@/app/api/v1/orders/[id]/pack/route";
import { POST as postPayment } from "@/app/api/v1/orders/[id]/payments/route";
import { POST as postRefund } from "@/app/api/v1/orders/[id]/refunds/route";
import * as order from "@/app/api/v1/orders/[id]/route";
import { POST as postShip } from "@/app/api/v1/orders/[id]/ship/route";
import * as orders from "@/app/api/v1/orders/route";
import { GET as getAnalyticsClients } from "@/app/api/v1/analytics/clients/route";
import { GET as getAnalyticsEmployees } from "@/app/api/v1/analytics/employees/route";
import { GET as getAnalyticsProducts } from "@/app/api/v1/analytics/products/route";
import { GET as getAnalyticsStock } from "@/app/api/v1/analytics/stock/route";
import { GET as getAnalyticsSummary } from "@/app/api/v1/analytics/summary/route";
import { GET as getReport } from "@/app/api/v1/reports/[name]/route";
import { GET as getMorning } from "@/app/api/v1/summary/route";
import * as notices from "@/app/api/v1/notifications/route";
import { POST as postRead } from "@/app/api/v1/notifications/read/route";
import { POST as postReturnApprove } from "@/app/api/v1/returns/[id]/approve/route";
import { POST as postReturnComplete } from "@/app/api/v1/returns/[id]/complete/route";
import { POST as postReturnReject } from "@/app/api/v1/returns/[id]/reject/route";
import { GET as getReturn } from "@/app/api/v1/returns/[id]/route";
import * as returns from "@/app/api/v1/returns/route";
import * as settings from "@/app/api/v1/settings/route";
import { POST as postAdjustment } from "@/app/api/v1/stock/adjustments/route";
import { GET as getLots } from "@/app/api/v1/stock/lots/route";
import * as receipts from "@/app/api/v1/stock/receipts/route";
import { POST as postWriteOff } from "@/app/api/v1/stock/write-offs/route";

const HOST = "crm.test";
export const PASSWORD = "test-password-1";

/** База с миграциями и сотрудниками готовится один раз на файл, каждый тест получает свою копию. */
const template = (async () => {
  const connection = await openPglite();
  await connection.migrate();
  const base = { passwordHash: await hashPassword(PASSWORD), mustChangePassword: false };
  await connection.db.insert(employees).values([
    { ...base, fullName: "Тест Админ", position: "Руководитель", login: "boss", role: "admin" },
    { ...base, fullName: "Тест Менеджер", position: "Менеджер", login: "manager", role: "employee", jobType: "manager" },
    { ...base, fullName: "Тест Курьер", position: "Курьер", login: "courier", role: "employee", jobType: "courier" },
  ]);
  // Утренняя сводка зависит от времени суток. Её включает только свой тест.
  await connection.db.insert(jobRuns).values({ name: "morning", ranAt: new Date("2100-01-01") });
  return connection.dump();
})();

export async function createTestDb() {
  const connection = await openPglite({ loadDataDir: await template });
  setConnection(connection);
  const rows = await connection.db.select().from(employees);
  const byLogin = (login: string) => rows.find((row) => row.login === login)!;
  return { ...connection, admin: byLogin("boss"), manager: byLogin("manager"), courier: byLogin("courier") };
}

type RequestOptions = { body?: unknown; session?: string; origin?: string | null; locale?: string; ip?: string; choice?: object };

function request(method: string, { body, session, origin = `http://${HOST}`, locale, ip }: RequestOptions = {}) {
  const cookies = [session && `crm_session=${session}`, locale && `crm_locale=${locale}`].filter(Boolean).join("; ");
  const headers = new Headers({ host: HOST });
  if (cookies) headers.set("cookie", cookies);
  if (origin) headers.set("origin", origin);
  if (ip) headers.set("x-forwarded-for", ip);
  return new Request(`http://${HOST}/api`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

export const api = {
  login: (login: string, password: string, options: RequestOptions = {}) =>
    postLogin(request("POST", { ...options, body: { login, password, ...options.choice } })),
  logout: (session: string) => postLogout(request("POST", { session })),
  me: (session?: string) => getMe(request("GET", { session })),
  password: (session: string, body: unknown) => postPassword(request("POST", { session, body })),
  preferences: (body: unknown, session?: string) => patchPreferences(request("PATCH", { session, body })),
  employees: (session?: string) => getEmployees(request("GET", { session })),
  audit: (session?: string) => getAudit(request("GET", { session })),
  create: (body: unknown, options: RequestOptions) => postEmployee(request("POST", { ...options, body })),
  update: (id: string, body: unknown, session?: string) =>
    patchEmployee(request("PATCH", { session, body }), { params: Promise.resolve({ id }) }),
};

type Handler = (req: Request, args?: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** Метод и путь как в SPEC.md, раздел 18. */
const ROUTES: [method: string, path: RegExp, handler: Handler][] = [
  ["GET", /^\/products$/, products.GET],
  ["POST", /^\/assistant\/messages$/, postQuestion],
  ["GET", /^\/search$/, getSearch],
  ["PATCH", /^\/employees\/([^/]+)$/, patchEmployee],
  ["POST", /^\/calendar\/events$/, postCalendarEvent],
  ["POST", /^\/calendar\/disconnect$/, postCalendarOff],
  ["GET", /^\/assistant\/conversations$/, getConversations],
  ["GET", /^\/assistant\/conversations\/([^/]+)$/, getConversation],
  ["POST", /^\/products$/, products.POST],
  ["GET", /^\/products\/([^/]+)$/, product.GET],
  ["PATCH", /^\/products\/([^/]+)$/, product.PATCH],
  ["GET", /^\/products\/([^/]+)\/movements$/, getMovements],
  ["POST", /^\/products\/([^/]+)\/images$/, postImage],
  ["GET", /^\/product-images\/([^/]+)$/, image.GET],
  ["PATCH", /^\/product-images\/([^/]+)$/, image.PATCH],
  ["DELETE", /^\/product-images\/([^/]+)$/, image.DELETE],
  ["GET", /^\/categories$/, categories.GET],
  ["POST", /^\/categories$/, categories.POST],
  ["PATCH", /^\/categories\/([^/]+)$/, category.PATCH],
  ["GET", /^\/stock\/receipts$/, receipts.GET],
  ["POST", /^\/stock\/receipts$/, receipts.POST],
  ["POST", /^\/stock\/write-offs$/, postWriteOff],
  ["POST", /^\/stock\/adjustments$/, postAdjustment],
  ["GET", /^\/stock\/lots$/, getLots],
  ["GET", /^\/clients$/, clients.GET],
  ["POST", /^\/clients$/, clients.POST],
  ["GET", /^\/clients\/([^/]+)$/, client.GET],
  ["PATCH", /^\/clients\/([^/]+)$/, client.PATCH],
  ["POST", /^\/clients\/([^/]+)\/transfer$/, postTransfer],
  ["GET", /^\/settings$/, settings.GET],
  ["PATCH", /^\/settings$/, settings.PATCH],
  ["GET", /^\/clients\/([^/]+)\/orders$/, getClientOrders],
  ["GET", /^\/clients\/([^/]+)\/transactions$/, getClientTransactions],
  ["GET", /^\/clients\/([^/]+)\/bonuses$/, getBonuses],
  ["POST", /^\/clients\/([^/]+)\/bonuses\/adjust$/, postBonus],
  ["GET", /^\/orders$/, orders.GET],
  ["POST", /^\/orders$/, orders.POST],
  ["GET", /^\/orders\/([^/]+)$/, order.GET],
  ["PATCH", /^\/orders\/([^/]+)$/, order.PATCH],
  ["DELETE", /^\/orders\/([^/]+)$/, order.DELETE],
  ["POST", /^\/orders\/([^/]+)\/confirm$/, postConfirm],
  ["POST", /^\/orders\/([^/]+)\/pack$/, postPack],
  ["POST", /^\/orders\/([^/]+)\/ship$/, postShip],
  ["POST", /^\/orders\/([^/]+)\/cancel$/, postCancel],
  ["POST", /^\/orders\/([^/]+)\/payments$/, postPayment],
  ["POST", /^\/orders\/([^/]+)\/refunds$/, postRefund],
  ["POST", /^\/orders\/([^/]+)\/payment-links$/, postLink],
  ["POST", /^\/payment-links\/([^/]+)\/close$/, postLinkClose],
  ["POST", /^\/payment-links\/([^/]+)\/refresh$/, postLinkRefresh],
  ["GET", /^\/deliveries$/, deliveries.GET],
  ["POST", /^\/deliveries$/, deliveries.POST],
  ["GET", /^\/deliveries\/([^/]+)$/, delivery.GET],
  ["PATCH", /^\/deliveries\/([^/]+)$/, delivery.PATCH],
  ["DELETE", /^\/deliveries\/([^/]+)$/, delivery.DELETE],
  ["POST", /^\/deliveries\/([^/]+)\/complete$/, postComplete],
  ["POST", /^\/deliveries\/([^/]+)\/fail$/, postFail],
  ["POST", /^\/deliveries\/([^/]+)\/accept-return$/, postAcceptReturn],
  ["POST", /^\/deliveries\/([^/]+)\/photos$/, postDeliveryPhoto],
  ["GET", /^\/delivery-photos\/([^/]+)$/, getDeliveryPhoto],
  ["GET", /^\/analytics\/summary$/, getAnalyticsSummary],
  ["GET", /^\/analytics\/products$/, getAnalyticsProducts],
  ["GET", /^\/analytics\/employees$/, getAnalyticsEmployees],
  ["GET", /^\/analytics\/clients$/, getAnalyticsClients],
  ["GET", /^\/analytics\/stock$/, getAnalyticsStock],
  ["GET", /^\/reports\/([^/]+)$/, getReport],
  ["GET", /^\/summary$/, getMorning],
  ["GET", /^\/returns$/, returns.GET],
  ["POST", /^\/returns$/, returns.POST],
  ["GET", /^\/returns\/([^/]+)$/, getReturn],
  ["POST", /^\/returns\/([^/]+)\/approve$/, postReturnApprove],
  ["POST", /^\/returns\/([^/]+)\/reject$/, postReturnReject],
  ["POST", /^\/returns\/([^/]+)\/complete$/, postReturnComplete],
  ["GET", /^\/notifications$/, notices.GET],
  ["POST", /^\/notifications\/read$/, postRead],
  ["GET", /^\/finance\/summary$/, getSummary],
  ["GET", /^\/finance\/transactions$/, getTransactions],
  ["POST", /^\/finance\/transactions\/([^/]+)\/reverse$/, postReverse],
  ["GET", /^\/finance\/debts$/, getDebts],
  ["POST", /^\/cash-handovers$/, postHandover],
];

let repeatKeys = 0;

export async function call(session: string | undefined, method: string, url: string, body?: unknown, key = `test-${++repeatKeys}`) {
  const { pathname, search } = new URL(url, `http://${HOST}`);
  for (const [routeMethod, pattern, handler] of ROUTES) {
    const match = routeMethod === method && pathname.match(pattern);
    if (!match) continue;
    const headers = new Headers({ host: HOST, origin: `http://${HOST}`, "idempotency-key": key });
    if (session) headers.set("cookie", `crm_session=${session}`);
    const payload = body instanceof Uint8Array ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body);
    const req = new Request(`http://${HOST}/api/v1${pathname}${search}`, { method, headers, body: payload });
    const response = await handler(req, { params: Promise.resolve({ id: match[1] ?? "", name: match[1] ?? "" }) });
    const isJson = response.headers.get("content-type")?.includes("json");
    return { status: response.status, headers: response.headers, data: (isJson ? await response.json() : response.status === 204 ? null : Buffer.from(await response.arrayBuffer())) as any };
  }
  throw new Error(`Нет такого адреса: ${method} ${pathname}`);
}

export async function signIn(login: string, password = PASSWORD) {
  const response = await api.login(login, password);
  const session = response.headers.getSetCookie().join(";").match(/crm_session=([^;]+)/)?.[1];
  if (response.status !== 200 || !session) throw new Error(`Вход не удался: ${response.status}`);
  return session;
}
