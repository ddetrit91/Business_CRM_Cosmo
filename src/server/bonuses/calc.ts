import { percentOf } from "../orders/calc";

/** `accrued` — начислено за заказ без уже отозванного, `kept` — сколько денег стоит товар, оставшийся у клиента. */
export type BonusBasis = { isAccrued: boolean; accrued: number; burned: number; percent: number; kept: number };

/** Сколько баллов отозвать, чтобы осталось положенное за оставшийся товар. Сгоревшими клиент не воспользовался, их не отзываем. */
export const clawbackOf = ({ isAccrued, accrued, burned, percent, kept }: BonusBasis) =>
  isAccrued ? Math.max(0, accrued - burned - percentOf(kept, percent)) : 0;

/** Что возврат на сумму `net` и `spentBack` баллов изменит в деньгах и баллах. По этому же расчёту его проводит сервер. */
export function returnEffect(basis: BonusBasis, remaining: number, net: number, spentBack: number) {
  const after = { ...basis, kept: basis.kept - net };
  const clawback = clawbackOf(after);
  // Возврат погасил остаток долга: баллы за оставшийся товар начисляются впервые.
  const accrual = !basis.isAccrued && remaining - net <= 0 ? percentOf(after.kept, basis.percent) : 0;
  return {
    debtCut: Math.min(net, Math.max(0, remaining)),
    toRefund: Math.max(0, net - remaining),
    clawback,
    accrual,
    bonusDelta: spentBack - clawback + accrual,
  };
}

type Row = { id: number; type: string; delta: number };

/**
 * Какая часть начисления сгорела. Баллы расходуются по порядку поступления, поэтому каждое поступление
 * и каждый расход занимают свой отрезок на общей линии. Сгоревшее — общая часть отрезков.
 */
export function burnedPart(rows: Row[], accrualId: number) {
  let income = 0;
  let own: [number, number] = [0, 0];
  for (const { id, delta } of rows) {
    if (delta <= 0) continue;
    if (id === accrualId) own = [income, income + delta];
    income += delta;
  }
  let outgo = 0;
  let burned = 0;
  for (const { type, delta } of rows) {
    if (delta >= 0) continue;
    const [from, to] = [outgo, outgo - delta];
    if (type === "expire") burned += Math.max(0, Math.min(to, own[1]) - Math.max(from, own[0]));
    outgo = to;
  }
  return burned;
}
