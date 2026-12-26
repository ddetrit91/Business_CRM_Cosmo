import type { Actor } from "../auth/actor";
import type { Db } from "../db/client";
import type { Order } from "../db/schema";
import { notify, settleNotices } from "../notifications/service";
import { orderNumber } from "../orders/calc";
import { balanceOf } from "./ledger";

/** Сообщает администраторам о переплате с её текущей суммой. Прежнее сообщение по заказу закрывает. Возвращает сумму к возврату. */
export async function noticeOverpaid(tx: Db, actor: Actor, order: Order) {
  const { remaining } = await balanceOf(tx, order.id);
  const overpaid = Math.max(0, -remaining);
  // Долг могла закрыть не только оплата, но и возврат товара.
  if (remaining <= 0) await settleNotices(tx, `debt_overdue:${order.id}`);
  await settleNotices(tx, `refund_due:${order.id}:`);
  if (overpaid > 0) {
    await notify(tx, { type: "refund_due", key: `refund_due:${order.id}:${crypto.randomUUID()}`, admins: true, except: actor.isSystem ? undefined : actor.id, href: `/orders/${order.id}`, params: { number: orderNumber(order.number), amount: overpaid } });
  }
  return overpaid;
}
