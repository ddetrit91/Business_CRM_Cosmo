import { useId } from "react";
import styles from "./flask.module.css";

const BOTTOM = 58;
const HEIGHT = 40;

type Props = { onHand: number; reserved: number; available: number; minStock: number; size?: number };

/**
 * Остаток как уровень жидкости: снизу обещанное по заказам, над ним доступное, сверху просроченное.
 * Риска — минимальный остаток: если доступное ниже неё, товар пора заказать.
 */
export function Flask({ onHand, reserved, available, minStock, size = 30 }: Props) {
  const clip = useId();
  const full = Math.max(onHand, reserved + minStock * 3, 1);
  const y = (amount: number) => BOTTOM - (HEIGHT * amount) / full;
  const layer = (from: number, to: number) => ({ y: y(to), height: Math.max(0, y(from) - y(to)) });
  const sellable = reserved + available;
  return (
    <svg width={size} height={size * 1.7} viewBox="0 0 36 61" className={styles.flask} aria-hidden>
      <clipPath id={clip}>
        <path d="M13 11h10v5c0 2 9 3 9 9v28a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V25c0-6 9-7 9-9z" />
      </clipPath>
      <rect x="11" y="2" width="14" height="8" rx="2" className={styles.cap} />
      <g clipPath={`url(#${clip})`}>
        <rect width="36" height="61" className={styles.glass} />
        <rect width="36" {...layer(0, reserved)} className={styles.reserved} />
        <rect width="36" {...layer(reserved, sellable)} className={available <= minStock ? styles.low : styles.available} />
        <rect width="36" {...layer(Math.min(sellable, onHand), onHand)} className={styles.expired} />
        <rect x="8" y="26" width="2" height="26" rx="1" className={styles.shine} />
      </g>
      {minStock > 0 && <path d={`M22 ${y(reserved + minStock)}h14`} className={styles.mark} />}
    </svg>
  );
}
