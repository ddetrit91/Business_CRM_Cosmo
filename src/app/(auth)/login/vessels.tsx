import { useTranslations } from "next-intl";
import type { CSSProperties } from "react";
import styles from "./login.module.css";

/** Уровень жидкости по высоте рисунка: чем больше заполнено полей, тем выше. */
const LEVELS = [330, 276, 224];

// from — где жидкость стоит в первый момент, до выравнивания.
const VESSELS = [
  { name: "orders", x: 34, width: 80, from: 190, color: "#e39a2d", top: "#f6c57c" },
  { name: "clients", x: 152, width: 92, from: 408, color: "#d77fb3", top: "#f0b4dc" },
  { name: "stock", x: 284, width: 58, from: 408, color: "#82d3bc", top: "#c4efe1" },
  { name: "delivery", x: 382, width: 104, from: 408, color: "#f3e4ee", top: "#ffffff" },
  { name: "finance", x: 526, width: 84, from: 408, color: "#a9bdfa", top: "#d5defd" },
] as const;

function Glass() {
  return (
    <>
      <rect x="34" y="176" width="80" height="230" rx="22" />
      <rect x="64" y="92" width="20" height="100" rx="8" />
      <ellipse cx="74" cy="76" rx="15" ry="26" />
      <rect x="152" y="214" width="92" height="192" rx="16" />
      <rect x="176" y="184" width="44" height="42" rx="4" />
      <rect x="284" y="70" width="58" height="336" rx="29" />
      <rect x="382" y="244" width="104" height="162" rx="24" />
      <rect x="402" y="222" width="64" height="34" rx="4" />
      <rect x="526" y="168" width="84" height="238" rx="32" />
      <rect x="552" y="128" width="32" height="54" rx="4" />
      {VESSELS.map(({ name, x, width }) => (
        <rect key={name} x={x + width / 2 - 8} y="396" width="16" height="46" />
      ))}
      <rect x="66" y="430" width="510" height="20" rx="10" />
    </>
  );
}

/**
 * Сообщающиеся сосуды: жидкость из «Заказов» расходится по остальным модулям.
 * Так система и работает — действие в одном разделе сразу меняет другие.
 */
export function Vessels({ filled }: { filled: number }) {
  const t = useTranslations("login.vessels");
  const level = LEVELS[Math.min(filled, LEVELS.length - 1)];
  return (
    <svg className={styles.vessels} viewBox="0 0 644 496" preserveAspectRatio="xMinYMax meet" aria-hidden>
      <defs>
        <clipPath id="glass">
          <Glass />
        </clipPath>
        {/* В общей трубке цвета разделов перетекают один в другой. */}
        <linearGradient id="flow" gradientUnits="userSpaceOnUse" x1="74" x2="568">
          {VESSELS.map(({ name, x, width, color }) => (
            <stop key={name} offset={(x + width / 2 - 74) / 494} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <g>
        <rect x="170" y="164" width="56" height="24" rx="5" fill="#e39a2d" />
        <rect x="394" y="200" width="80" height="26" rx="6" fill="#e59acb" />
        <rect x="546" y="112" width="44" height="22" rx="5" fill="#f3e9f4" />
        <path d="M556 112V84a12 12 0 0 1 24 0v28z" fill="#82d3bc" />
      </g>
      <g className={styles.glass}>
        <Glass />
      </g>
      <g clipPath="url(#glass)">
        {VESSELS.map(({ name, x, width, from, color, top }, index) => (
          <g
            key={name}
            className={styles.liquid}
            style={{ "--level": `${level}px`, "--from": `${from}px`, "--delay": `${200 + index * 90}ms` } as CSSProperties}
          >
            <rect x={x} width={width} height="420" fill={color} />
            <rect x={x} width={width} height="5" fill={top} />
          </g>
        ))}
        <rect x="60" y="406" width="524" height="50" fill="url(#flow)" />
      </g>
      <g className={styles.shine}>
        <rect x="46" y="204" width="5" height="150" rx="2.5" />
        <rect x="164" y="236" width="5" height="120" rx="2.5" />
        <rect x="295" y="104" width="5" height="240" rx="2.5" />
        <rect x="396" y="270" width="5" height="90" rx="2.5" />
        <rect x="541" y="206" width="5" height="150" rx="2.5" />
      </g>
      {VESSELS.map(({ name, x, width }) => (
        <text key={name} x={x + width / 2} y="482" textAnchor="middle" className={styles.vesselLabel}>
          {t(name)}
        </text>
      ))}
    </svg>
  );
}
