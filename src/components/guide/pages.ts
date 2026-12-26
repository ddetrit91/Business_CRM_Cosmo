/** Шаг подсказки: место на экране, которое подсвечивается. Нет его на странице — шаг пропускается, поэтому роли отдельно не описаны. */
type Step = { id: string; target: string };
type Page = { path: RegExp; steps: readonly Step[] };

const mark = (name: string) => `[data-guide="${name}"]`;
const filters = { id: "filters", target: mark("filters") };
const tabs = { id: "tabs", target: mark("tabs") };
const row = { id: "row", target: "main tbody tr" };
const add = { id: "add", target: "main header .primary" };
const exportFile = { id: "export", target: mark("export") };
const id = "[^/]+";
const at = (path: string) => new RegExp(`^${path}$`);

/** Порядок важен: точный адрес стоит раньше адреса с номером записи. Тексты — в `guide.pages`. */
export const GUIDE_PAGES = {
  home: {
    path: at("/"),
    steps: [
      { id: "menu", target: mark("menu") },
      { id: "create", target: mark("create") },
      { id: "period", target: mark("period") },
      { id: "sales", target: mark("sales") },
      { id: "tiles", target: mark("tiles") },
      { id: "attention", target: mark("attention") },
      { id: "assistant", target: mark("assistant") },
    ],
  },
  summary: { path: at("/summary"), steps: [{ id: "numbers", target: "main section" }] },
  orderForm: {
    path: at("/orders/new"),
    steps: [
      { id: "client", target: "main form section:nth-of-type(1)" },
      { id: "goods", target: "main form section:nth-of-type(2)" },
      { id: "address", target: "main form section:nth-of-type(3)" },
      { id: "plan", target: "main form aside" },
      { id: "save", target: "main form .primary" },
    ],
  },
  orderEdit: {
    path: at(`/orders/${id}/edit`),
    steps: [
      { id: "goods", target: "main form section:nth-of-type(2)" },
      { id: "plan", target: "main form aside" },
      { id: "save", target: "main form .primary" },
    ],
  },
  order: {
    path: at(`/orders/${id}`),
    steps: [
      { id: "flow", target: mark("flow") },
      { id: "actions", target: `${mark("actions")} .primary` },
      { id: "payment", target: mark("payment") },
      { id: "delivery", target: mark("delivery") },
    ],
  },
  orders: { path: at("/orders"), steps: [add, filters, row] },
  client: {
    path: at(`/clients/${id}`),
    steps: [add, { id: "work", target: mark("work") }, { id: "bonuses", target: mark("bonuses") }],
  },
  clients: { path: at("/clients"), steps: [add, filters, row] },
  deliveries: {
    path: at("/deliveries"),
    steps: [
      { id: "back", target: mark("back") },
      { id: "waiting", target: mark("waiting") },
      { id: "day", target: mark("day") },
      tabs,
    ],
  },
  return: { path: at(`/returns/${id}`), steps: [{ id: "actions", target: "main header .primary" }] },
  returns: { path: at("/returns"), steps: [filters, row] },
  receipt: { path: at("/inventory/receipts/new"), steps: [{ id: "goods", target: mark("lines") }, { id: "save", target: "main form .primary" }] },
  receipts: { path: at("/inventory/receipts"), steps: [{ id: "row", target: "main details summary" }] },
  expiry: { path: at("/inventory/expiry"), steps: [filters, row] },
  writeOffs: { path: at("/inventory/write-offs"), steps: [] },
  product: { path: at(`/inventory/${id}`), steps: [{ id: "level", target: mark("level") }, { id: "lots", target: "main tbody tr" }] },
  inventory: { path: at("/inventory"), steps: [add, tabs, filters, row] },
  debts: { path: at("/finance/debts"), steps: [filters, row] },
  cash: { path: at("/finance/cash"), steps: [{ id: "row", target: `${mark("couriers")} tbody tr` }] },
  finance: { path: at("/finance"), steps: [{ id: "totals", target: mark("totals") }, tabs, filters, exportFile] },
  analytics: { path: at("/analytics"), steps: [tabs, { id: "period", target: mark("period") }, exportFile] },
  assistant: { path: at("/assistant"), steps: [{ id: "ask", target: "main textarea" }] },
  employees: { path: at("/employees"), steps: [add, row] },
  settings: { path: at("/settings"), steps: [{ id: "sales", target: "main form section" }, { id: "connections", target: "#connections" }] },
  audit: { path: at("/audit"), steps: [{ id: "entry", target: "main ol li" }] },
  notifications: { path: at("/notifications"), steps: [filters] },
  profile: { path: at("/profile"), steps: [{ id: "view", target: "main section:nth-of-type(1)" }, { id: "password", target: "main section:nth-of-type(2)" }] },
  courierOrder: {
    path: at(`/courier/${id}`),
    steps: [
      { id: "contact", target: mark("contact") },
      { id: "money", target: mark("collect") },
      { id: "result", target: mark("result") },
    ],
  },
  courier: { path: at("/courier"), steps: [{ id: "cash", target: mark("cash") }, { id: "row", target: "main section li" }] },
} as const satisfies Record<string, Page>;

export type GuidePage = keyof typeof GUIDE_PAGES;

export function guideFor(pathname: string): GuidePage | undefined {
  return (Object.keys(GUIDE_PAGES) as GuidePage[]).find((key) => GUIDE_PAGES[key].path.test(pathname));
}
