import { useTranslations } from "next-intl";
import { formatNumber, formatSigned } from "@/components/format";
import { returnEffect, type BonusBasis } from "@/server/bonuses/calc";
import orderStyles from "../orders/orders.module.css";

type Props = { basis: BonusBasis; balance: number | null; remaining: number; net: number; bonus: number; good?: number; damaged?: number };

/** Что изменит возврат: склад, деньги и баллы. Одинаково в заявке, в карточке и при приёме товара. */
export function ReturnEffects({ basis, balance, remaining, net, bonus, good = 0, damaged = 0 }: Props) {
  const t = useTranslations("returns");
  const common = useTranslations("common");
  const money = (value: number) => common("money", { value: formatNumber(value) });
  const { debtCut, toRefund, clawback, accrual, bonusDelta } = returnEffect(basis, remaining, net, bonus);
  const after = balance === null ? null : balance + bonusDelta;
  return (
    <>
      <ul className={orderStyles.effects} aria-live="polite">
        {good > 0 && <li>{t("effectGood", { count: good })}</li>}
        {damaged > 0 && <li>{t("effectDamaged", { count: damaged })}</li>}
        {net > 0 && <li>{t("effectCredit", { value: money(net) })}</li>}
        {debtCut > 0 && <li>{t("effectDebtCut", { value: money(debtCut) })}</li>}
        {toRefund > 0 && <li>{t("effectRefund", { value: money(toRefund) })}</li>}
        {bonus > 0 && <li>{t("effectBonus", { value: formatNumber(bonus) })}</li>}
        {clawback > 0 && <li>{t("effectClawback", { value: formatNumber(clawback) })}</li>}
        {accrual > 0 && <li>{t("effectAccrual", { value: formatNumber(accrual) })}</li>}
        {after !== null && bonusDelta !== 0 && <li>{t("effectBalance", { value: after < 0 ? formatSigned(after) : formatNumber(after) })}</li>}
      </ul>
      {after !== null && after < 0 && clawback > 0 && <p className={orderStyles.problem}>{t("negativeBalance")}</p>}
    </>
  );
}
