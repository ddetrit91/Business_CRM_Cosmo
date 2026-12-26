import { z } from "zod";
import { assertOffice, type Actor } from "../auth/actor";
import { listProducts } from "../catalog/service";
import { listClients } from "../clients/service";
import type { Db } from "../db/client";
import { listOrders } from "../orders/queries";
import { search } from "../validation";

export const searchFilter = z.object({ q: search.default("") });
const SHOWN = 5;

/** Общий поиск. Права те же, что у списков: он читает через них. */
export async function searchAll(db: Db, actor: Actor, { q }: z.infer<typeof searchFilter>) {
  assertOffice(actor);
  if (q.length < 2) return { orders: [], clients: [], products: [] };
  const [orders, clients, products] = await Promise.all([
    listOrders(db, actor, { q, state: "all", page: 1 }),
    listClients(db, actor, { q, state: "all", page: 1 }),
    listProducts(db, actor, { q, state: "active", page: 1 }),
  ]);
  return {
    orders: orders.items.slice(0, SHOWN).map(({ id, number, clientName, status }) => ({ id, number, clientName, status })),
    clients: clients.items.slice(0, SHOWN).map(({ id, fullName, salon }) => ({ id, fullName, salon })),
    products: products.items.slice(0, SHOWN).map(({ id, sku, nameRu, nameUz }) => ({ id, sku, nameRu, nameUz })),
  };
}
export type SearchResult = Awaited<ReturnType<typeof searchAll>>;
