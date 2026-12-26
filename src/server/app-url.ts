/** Адрес, по которому CRM открывают в браузере. Нужен там, где ссылка уходит за её пределы. */
export function appUrl(path: string) {
  const base = process.env.APP_URL?.trim() || (process.env.NODE_ENV === "production" ? "" : "http://localhost:3000");
  if (!base) throw new Error("В .env не заполнен APP_URL — адрес, по которому открывается CRM");
  return new URL(path, base).href;
}
