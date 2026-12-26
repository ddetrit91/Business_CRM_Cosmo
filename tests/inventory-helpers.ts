import { expect } from "vitest";
import { addDays, today } from "@/server/dates";
import { call, createTestDb, signIn } from "./helpers";

export const inDays = (days: number) => addDays(today(), days);

/** Новая база с категорией и тремя вошедшими сотрудниками. */
export async function createInventory() {
  const ctx = await createTestDb();
  const [admin, manager, courier] = await Promise.all([signIn("boss"), signIn("manager"), signIn("courier")]);
  const categoryId: string = (await call(admin, "POST", "/categories", { nameRu: "Пилинги", nameUz: "Пилинглар" })).data.id;

  const form = (sku: string, extra = {}) => ({ sku, nameRu: `Товар ${sku}`, nameUz: `Маҳсулот ${sku}`, categoryId, salePrice: 200_000, minStock: 5, tracksExpiry: true, ...extra });
  return {
    ...ctx,
    session: { admin, manager, courier },
    categoryId,
    form,
    async addProduct(sku: string, extra = {}) {
      const { status, data } = await call(admin, "POST", "/products", form(sku, extra));
      expect(status, JSON.stringify(data)).toBe(201);
      return data.id as string;
    },
    receive: (items: object[], key?: string, extra = {}) => call(admin, "POST", "/stock/receipts", { receivedOn: today(), items, ...extra }, key),
    card: async (id: string) => (await call(admin, "GET", `/products/${id}`)).data,
    lotsOf: async (id: string) => (await call(admin, "GET", `/stock/lots?product=${id}`)).data.items,
  };
}

export const item = (productId: string, quantity: number, unitCost = 100_000, days = 100) => ({ productId, quantity, unitCost, expiresOn: inDays(days) });
