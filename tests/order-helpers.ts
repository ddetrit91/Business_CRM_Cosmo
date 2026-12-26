import { expect } from "vitest";
import { call } from "./helpers";
import { createInventory, item } from "./inventory-helpers";

let phones = 0;

/** Склад с двумя товарами и клиент менеджера с адресом. */
export async function createShop({ creditLimit = 0, bonuses = 0, stockA = 10, stockB = 5 } = {}) {
  const shop = await createInventory();
  const { admin, manager } = shop.session;
  const a = await shop.addProduct("AA-1", { salePrice: 200_000 });
  const b = await shop.addProduct("BB-1", { salePrice: 400_000 });
  expect((await shop.receive([item(a, stockA, 100_000), item(b, stockB, 250_000)])).status).toBe(201);

  async function addClient(extra = {}) {
    const phone = `+99800000${String(++phones).padStart(4, "0")}`;
    const { status, data } = await call(admin, "POST", "/clients", { fullName: "Тест Клиент", phone, ownerId: shop.manager.id, creditLimit, ...extra });
    expect(status, JSON.stringify(data)).toBe(201);
    return data.id as string;
  }
  const clientId = await addClient();
  if (bonuses) expect((await call(admin, "POST", `/clients/${clientId}/bonuses/adjust`, { delta: bonuses, comment: "Начальные баллы" })).status).toBe(201);

  const form = (extra = {}) => ({ clientId, items: [{ productId: a, quantity: 1 }], paymentPlan: "prepaid", address: "Ташкент, улица Примерная, 1", ...extra });
  const order = async (id: string, session = admin) => (await call(session, "GET", `/orders/${id}`)).data;

  /** Действие с заказом так, как его делает экран: с версией, которую видел человек. */
  async function act(id: string, action: string, body = {}, session = manager, key?: string) {
    const { version, total } = await order(id);
    return call(session, "POST", `/orders/${id}/${action}`, { version, ...(action === "confirm" && { total }), ...(action === "ship" && { courierId: shop.courier.id }), ...body }, key);
  }
  async function must(result: Promise<{ status: number; data: any }>) {
    const { status, data } = await result;
    expect(status, JSON.stringify(data)).toBeLessThan(300);
    return data;
  }
  return {
    ...shop,
    a,
    b,
    clientId,
    addClient,
    form,
    order,
    act,
    must,
    create: async (extra = {}, session = manager) => (await must(call(session, "POST", "/orders", form(extra)))).id as string,
    async confirmed(extra = {}) {
      const id = (await must(call(manager, "POST", "/orders", form(extra)))).id as string;
      await must(act(id, "confirm"));
      return id;
    },
    async packed(extra = {}) {
      const id = (await must(call(manager, "POST", "/orders", form(extra)))).id as string;
      await must(act(id, "confirm"));
      await must(act(id, "pack"));
      return id;
    },
    pay: (id: string, amount: number, method = "cash", key?: string) => call(manager, "POST", `/orders/${id}/payments`, { amount, method }, key),
    async complete(id: string, body = {}, session = admin, key?: string) {
      const { deliveries } = await order(id);
      return call(session, "POST", `/deliveries/${deliveries[0].id}/complete`, { recipientType: "client", ...body }, key);
    },
    bonus: async (id = clientId) => (await call(admin, "GET", `/clients/${id}/bonuses`)).data.balance as number,
    stock: async (id: string) => {
      const { onHand, reserved } = (await call(admin, "GET", `/products/${id}`)).data;
      return [onHand, reserved];
    },
    /** На складе, в резерве, в пути, продано. */
    states: async (id: string) => {
      const { onHand, reserved, inTransit, sold } = (await call(admin, "GET", `/products/${id}`)).data;
      return [onHand, reserved, inTransit, sold];
    },
  };
}
