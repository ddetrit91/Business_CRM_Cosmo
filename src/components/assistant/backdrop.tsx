import type { CSSProperties, ReactNode } from "react";
import styles from "./backdrop.module.css";

/** Предметы нарисованы двумя цветами: стекло — currentColor, содержимое — янтарное. */
const SHAPES = {
  flask: (
    <>
      <path d="M18 5h12v13l11 20a4 4 0 0 1-3.5 6h-27A4 4 0 0 1 7 38l11-20z" />
      <path d="M14.5 29h19l6 10.5a2 2 0 0 1-1.8 3H10.3a2 2 0 0 1-1.8-3z" className={styles.fill} />
    </>
  ),
  dropper: (
    <>
      <path d="M20 2h8v9h-8zM16 11h16v6H16zM12 21a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v21a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" />
      <path d="M15 29h18v12a2 2 0 0 1-2 2H17a2 2 0 0 1-2-2z" className={styles.fill} />
    </>
  ),
  jar: (
    <>
      <path d="M8 10h32v9H8zM10 21h28v16a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5z" />
      <path d="M13 28h22v8a3 3 0 0 1-3 3H16a3 3 0 0 1-3-3z" className={styles.fill} />
    </>
  ),
  tube: (
    <>
      <path d="M12 3h24l-3 33H15zM17 38h14v8H17z" />
      <path d="M15.5 18h17l-1.3 15H16.8z" className={styles.fill} />
    </>
  ),
  drop: <path d="M24 4c8 11 13 18 13 25a13 13 0 0 1-26 0c0-7 5-14 13-25z" className={styles.fill} />,
} satisfies Record<string, ReactNode>;

/** x и y — место в процентах, size — в пикселях, tilt — наклон, time — секунды на одно движение. */
const THINGS: { shape: keyof typeof SHAPES; x: number; y: number; size: number; tilt: number; time: number }[] = [
  { shape: "dropper", x: 80, y: 5, size: 58, tilt: 14, time: 8 },
  { shape: "drop", x: 58, y: 17, size: 24, tilt: -8, time: 6 },
  { shape: "tube", x: 4, y: 27, size: 50, tilt: -18, time: 9 },
  { shape: "jar", x: 76, y: 41, size: 54, tilt: 10, time: 10 },
  { shape: "flask", x: 13, y: 57, size: 66, tilt: -10, time: 9 },
  { shape: "drop", x: 50, y: 64, size: 30, tilt: 8, time: 7 },
  { shape: "dropper", x: 68, y: 66, size: 48, tilt: -14, time: 11 },
];
const BUBBLES = [
  { x: 9, size: 10, time: 13 },
  { x: 31, size: 16, time: 17 },
  { x: 47, size: 8, time: 11 },
  { x: 64, size: 13, time: 15 },
  { x: 90, size: 9, time: 12 },
];

/** Склянки и пузырьки за текстом чата. Движутся, пока нечего читать: до первого вопроса и в ожидании ответа. */
export function Backdrop({ isCalm }: { isCalm: boolean }) {
  return (
    <div className={styles.backdrop} data-calm={isCalm} aria-hidden>
      {THINGS.map(({ shape, x, y, size, tilt, time }, index) => (
        <svg key={index} viewBox="0 0 48 48" width={size} height={size} className={styles.thing} style={{ left: `${x}%`, top: `${y}%`, "--tilt": `${tilt}deg`, "--time": `${time}s`, "--start": `${index * -1.7}s` } as CSSProperties}>
          {SHAPES[shape]}
        </svg>
      ))}
      {BUBBLES.map(({ x, size, time }, index) => (
        <i key={index} className={styles.bubble} style={{ left: `${x}%`, width: size, height: size, "--time": `${time}s`, "--start": `${index * -3.1}s` } as CSSProperties} />
      ))}
    </div>
  );
}
