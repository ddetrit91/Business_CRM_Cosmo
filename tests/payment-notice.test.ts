import { expect, it } from "vitest";
import { takeNewPayments } from "@/components/payment-notice";

const notice = (id: number, type = "online_paid") => ({ id, type, href: "/orders/1", params: { number: "ORD-000001", amount: 1000 } });

function createStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

it("об оплате сообщает один раз, а старые и чужие уведомления не всплывают", () => {
  const storage = createStorage();
  // Первое открытие CRM: то, что уже лежит в списке, не всплывает.
  expect(takeNewPayments([notice(5)], storage)).toEqual([]);
  expect(takeNewPayments([notice(7), notice(6, "order_confirmed"), notice(5)], storage).map(({ id }) => id)).toEqual([7]);
  expect(takeNewPayments([notice(7), notice(5)], storage)).toEqual([]);
  // Всё прочитано, потом приходит новая оплата.
  expect(takeNewPayments([], storage)).toEqual([]);
  expect(takeNewPayments([notice(9), notice(8)], storage)).toHaveLength(2);
});

it("первая в истории оплата тоже видна", () => {
  const storage = createStorage();
  expect(takeNewPayments([], storage)).toEqual([]);
  expect(takeNewPayments([notice(1)], storage)).toHaveLength(1);
});
