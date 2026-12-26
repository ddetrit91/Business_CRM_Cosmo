/** Доля от суммы, округлённая вниз. BigInt: произведение двух сумм не помещается в обычное число. */
export const share = (amount: number, part: number, whole: number) =>
  whole === 0 ? 0 : Number((BigInt(amount) * BigInt(part)) / BigInt(whole));

export const percentOf = (amount: number, percent: number) => share(amount, percent, 100);

/** Скидку администратора менеджер сохраняет в той же доле: если товара стало меньше, уменьшается и она. */
export const keptDiscount = (order: { discountAmount: number; itemsTotal: number }, itemsTotal: number) =>
  share(order.discountAmount, Math.min(itemsTotal, order.itemsTotal), order.itemsTotal);

/** Делит сумму по строкам. Остаток округления получает самая дорогая строка. */
function split(amount: number, totals: number[]) {
  const whole = totals.reduce((sum, value) => sum + value, 0);
  const parts = totals.map((value) => share(amount, value, whole));
  let rest = amount - parts.reduce((sum, value) => sum + value, 0);
  const byPrice = totals.map((_, index) => index).sort((a, b) => totals[b]! - totals[a]!);
  for (const index of byPrice) {
    const added = Math.min(rest, totals[index]! - parts[index]!);
    parts[index]! += added;
    rest -= added;
  }
  return parts;
}

type Line = { quantity: number; unitPrice: number };
type Terms = { discountAmount: number; bonusSpent: number; deliveryFee: number };

/**
 * Суммы заказа и доля денег и баллов в каждой строке. По этим долям потом
 * считается возврат, поэтому они в точности складываются в сумму заказа.
 */
export function calculate<T extends Line>(lines: T[], { discountAmount, bonusSpent, deliveryFee }: Terms) {
  const totals = lines.map((line) => line.quantity * line.unitPrice);
  const itemsTotal = totals.reduce((sum, value) => sum + value, 0);
  const discounts = split(discountAmount, totals);
  const left = totals.map((value, index) => value - discounts[index]!);
  const bonuses = split(bonusSpent, left);
  return {
    itemsTotal,
    total: itemsTotal - discountAmount - bonusSpent + deliveryFee,
    lines: lines.map((line, index) => ({
      ...line,
      lineTotal: totals[index]!,
      lineBonus: bonuses[index]!,
      lineNet: left[index]! - bonuses[index]!,
    })),
  };
}

type SoldLine = { quantity: number; lineNet: number; lineBonus: number };

/**
 * Сколько денег и баллов приходится на возвращаемый товар. Считается нарастающим итогом:
 * при возврате по частям сумма частей в точности равна стоимости строки.
 */
export function returnedPart({ quantity, lineNet, lineBonus }: SoldLine, before: number, now: number) {
  const part = (amount: number) => share(amount, before + now, quantity) - share(amount, before, quantity);
  return { net: part(lineNet), bonus: part(lineBonus) };
}

export type PaymentStatus = "unpaid" | "partial" | "paid" | "overpaid" | "settled";

/** Статус оплаты всегда вычисляется по операциям, вручную его не ставят. */
export function paymentStatus(charged: number, received: number): PaymentStatus {
  if (received > charged) return "overpaid";
  if (charged === 0) return "settled";
  if (received === charged) return "paid";
  return received === 0 ? "unpaid" : "partial";
}

export const orderNumber = (number: number) => `ORD-${String(number).padStart(6, "0")}`;
