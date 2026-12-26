import type { ReactNode } from "react";
import styles from "./scene.module.css";
import table from "./table.module.css";

const ink = "var(--s-ink)";
const hair = "var(--s-hair)";
const plum = "var(--s-plum)";
const pale = "var(--s-pale)";
const skin = "var(--s-skin)";
const amber = "var(--s-amber)";
const wood = "var(--s-wood)";
const rose = "var(--s-rose)";
const mint = "var(--s-mint)";

const floor = <rect x="3" y="57" width="74" height="6" rx="3" fill="var(--s-floor)" />;

const SCENES = {
  orders: (
    <>
      {floor}
      <rect x="14" y="28" width="30" height="29" rx="3" fill={amber} />
      <path d="M26 28h6v12h-6z" fill={pale} />
      <rect x="46" y="36" width="22" height="21" rx="3" fill={wood} />
      <path d="M54 36h5v9h-5z" fill={pale} />
      <path d="M21 15l7 7 13-15" fill="none" stroke={mint} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  clients: (
    <>
      {floor}
      <path d="M14 57V44a18 18 0 0 1 36 0v13z" fill={rose} />
      <path d="M20 20a12 14 0 0 1 24 0v10H20z" fill={hair} />
      <circle cx="32" cy="22" r="10" fill={skin} />
      <path d="M22 18q10 0 14-7 6 2 6 8 2-12-10-13-12 1-10 12z" fill={hair} />
      <path d="M27 44h10v13H27z" fill={pale} />
      <rect x="55" y="38" width="18" height="19" rx="5" fill={amber} />
      <rect x="53" y="31" width="22" height="8" rx="3" fill={plum} />
    </>
  ),
  inventory: (
    <>
      <path d="M6 5h5v58H6zM69 5h5v58h-5zM11 28h58v5H11zM11 56h58v5H11z" fill={plum} />
      <rect x="16" y="11" width="18" height="17" rx="2" fill={amber} />
      <rect x="38" y="15" width="12" height="13" rx="3" fill={rose} />
      <rect x="53" y="9" width="10" height="19" rx="4" fill={mint} />
      <rect x="16" y="40" width="12" height="16" rx="4" fill={mint} />
      <rect x="33" y="37" width="30" height="19" rx="2" fill={wood} />
      <path d="M45 37h6v8h-6z" fill={pale} />
    </>
  ),
  deliveries: (
    <>
      {floor}
      <g className={styles.drive}>
        <rect x="8" y="18" width="38" height="34" rx="4" fill={amber} />
        <path d="M46 27h14l12 13v12H46z" fill={plum} />
        <path d="M51 32h7l7 8H51z" fill={pale} />
        <rect x="21" y="29" width="12" height="13" rx="3" fill={pale} />
        <rect x="19" y="25" width="16" height="5" rx="2" fill={wood} />
        <circle cx="22" cy="53" r="7" fill={ink} />
        <circle cx="58" cy="53" r="7" fill={ink} />
        <circle cx="22" cy="53" r="2.5" fill={amber} />
        <circle cx="58" cy="53" r="2.5" fill={amber} />
      </g>
    </>
  ),
  returns: (
    <>
      {floor}
      <rect x="20" y="30" width="40" height="27" rx="3" fill={amber} />
      <path d="M36 30h8v11h-8z" fill={pale} />
      <path d="M62 23C56 8 32 5 21 16" fill="none" stroke={plum} strokeWidth="5" strokeLinecap="round" />
      <path d="M18 6v14h14" fill="none" stroke={plum} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  finance: (
    <>
      {floor}
      <rect x="5" y="27" width="46" height="28" rx="4" fill={mint} />
      <circle cx="28" cy="41" r="7" fill={pale} />
      <path d="M11 33h5v3h-5zM40 46h5v3h-5z" fill={pale} />
      <rect x="54" y="48" width="21" height="8" rx="4" fill={amber} />
      <rect x="52" y="39" width="21" height="8" rx="4" fill={wood} />
      <rect x="54" y="30" width="21" height="8" rx="4" fill={amber} />
      <rect x="53" y="21" width="21" height="8" rx="4" fill={wood} />
      <circle cx="64" cy="10" r="8" fill={amber} />
      <circle cx="64" cy="10" r="3.5" fill={pale} />
    </>
  ),
  analytics: (
    <>
      <rect x="8" y="32" width="16" height="25" rx="8" fill={pale} />
      <path d="M8 43h16v6a8 8 0 0 1-16 0z" fill={amber} />
      <rect x="32" y="19" width="16" height="38" rx="8" fill={pale} />
      <path d="M32 33h16v16a8 8 0 0 1-16 0z" fill={rose} />
      <rect x="56" y="4" width="16" height="53" rx="8" fill={pale} />
      <path d="M56 16h16v33a8 8 0 0 1-16 0z" fill={mint} />
      <rect x="3" y="57" width="74" height="6" rx="3" fill={plum} />
    </>
  ),
  assistant: (
    <>
      {floor}
      <path d="M12 5h40a8 8 0 0 1 8 8v18a8 8 0 0 1-8 8H29L17 50V39h-5a8 8 0 0 1-8-8V13a8 8 0 0 1 8-8z" fill={plum} />
      <circle cx="19" cy="22" r="3.5" fill={pale} />
      <circle cx="32" cy="22" r="3.5" fill={pale} />
      <circle cx="45" cy="22" r="3.5" fill={pale} />
      <rect x="55" y="38" width="17" height="19" rx="5" fill={amber} />
      <rect x="59" y="29" width="9" height="10" rx="2" fill={ink} />
    </>
  ),
  employees: (
    <>
      {floor}
      <path d="M41 57V46a15 15 0 0 1 30 0v11z" fill={amber} />
      <circle cx="56" cy="24" r="9" fill={skin} />
      <path d="M46 23a10 10 0 0 1 20 0q-9 0-13-5-2 5-7 5z" fill={ink} />
      <path d="M8 57V46a16 16 0 0 1 32 0v11z" fill={plum} />
      <path d="M14 18a10 12 0 0 1 20 0v12H14z" fill={hair} />
      <circle cx="24" cy="21" r="9" fill={skin} />
      <path d="M14 18q10 0 13-6 6 2 7 7 1-13-10-13-11 1-10 12z" fill={hair} />
      <rect x="28" y="44" width="8" height="9" rx="1.5" fill={pale} />
    </>
  ),
  audit: (
    <>
      {floor}
      <rect x="12" y="6" width="42" height="51" rx="5" fill={plum} />
      <rect x="20" y="11" width="29" height="41" rx="2" fill={pale} />
      <path d="M25 19h19v3H25zM25 27h14v3H25zM25 35h9v3h-9z" fill={rose} />
      <circle cx="56" cy="43" r="14" fill={amber} />
      <path d="M56 35v8l6 4" fill="none" stroke={pale} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  notifications: (
    <>
      {floor}
      <circle cx="40" cy="50" r="6" fill={plum} />
      <path d="M40 6a17 17 0 0 1 17 17c0 14 3 18 7 23H16c4-5 7-9 7-23A17 17 0 0 1 40 6z" fill={amber} />
      <path d="M13 26q0-9 6-16M67 26q0-9-6-16" fill="none" stroke={rose} strokeWidth="4" strokeLinecap="round" />
      <path d="M31 24q0-8 7-10" fill="none" stroke={pale} strokeWidth="3.5" strokeLinecap="round" />
    </>
  ),
  summary: (
    <>
      {floor}
      <path d="M36 57a19 19 0 0 1 38 0z" fill={amber} />
      <path d="M55 32v-7M71 39l5-5M40 38l-4-5" stroke={amber} strokeWidth="4" strokeLinecap="round" />
      <path d="M8 34h32v12a11 11 0 0 1-11 11H19A11 11 0 0 1 8 46z" fill={plum} />
      <path d="M40 38h3a5 5 0 0 1 0 11h-4" fill="none" stroke={plum} strokeWidth="4" />
      <path d="M18 27q-4-5 0-10t0-9M29 27q-4-5 0-10t0-9" fill="none" stroke={rose} strokeWidth="3.5" strokeLinecap="round" />
    </>
  ),
  settings: (
    <>
      <path d="M16 6v54M40 6v54M64 6v54" stroke="var(--s-floor)" strokeWidth="7" strokeLinecap="round" />
      <path d="M16 38v22M40 22v38M64 46v14" stroke={plum} strokeWidth="7" strokeLinecap="round" />
      <circle cx="16" cy="36" r="9" fill={amber} />
      <circle cx="40" cy="20" r="9" fill={rose} />
      <circle cx="64" cy="44" r="9" fill={mint} />
    </>
  ),
  nothing: (
    <>
      <path d="M6 5h5v58H6zM69 5h5v58h-5zM11 28h58v5H11zM11 56h58v5H11z" fill={plum} />
      <rect x="17" y="16" width="10" height="12" rx="3" fill={mint} />
      <circle cx="45" cy="32" r="13" fill={pale} />
      <circle cx="45" cy="32" r="13" fill="none" stroke={amber} strokeWidth="5" />
      <path d="M54 42l9 10" stroke={amber} strokeWidth="6" strokeLinecap="round" />
    </>
  ),
  broken: (
    <>
      {floor}
      <path d="M8 57c0-5 12-7 32-7s32 2 32 7z" fill={amber} />
      <path d="M31 8h16v14l14 26a6 6 0 0 1-5 9H22a6 6 0 0 1-5-9l14-26z" fill={plum} />
      <rect x="28" y="4" width="22" height="7" rx="3" fill={ink} />
      <path d="M42 22l-7 10 9 6-8 12" fill="none" stroke={pale} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type SceneName = keyof typeof SCENES;

/** Цвет шапки раздела тот же, что у его группы в меню: работа, товары и деньги, анализ, управление. */
const TONES: Partial<Record<SceneName, "goods" | "analysis" | "manage">> = {
  returns: "goods",
  inventory: "goods",
  finance: "goods",
  analytics: "analysis",
  assistant: "analysis",
  employees: "manage",
  settings: "manage",
  audit: "manage",
};

/** Рисунок раздела. Ничего не сообщает сверх текста рядом, поэтому скрыт от программ чтения с экрана. */
export const Scene = ({ name }: { name: SceneName }) => (
  <svg viewBox="0 0 80 66" className={styles.scene} data-scene={TONES[name] ?? "work"} aria-hidden>
    {SCENES[name]}
  </svg>
);

/** Пустой список: рисунок и подсказка, что делать дальше. */
export const Empty = ({ scene, className = table.empty, children }: { scene: SceneName; className?: string; children: ReactNode }) => (
  <div className={styles.empty}>
    <Scene name={scene} />
    <p className={className}>{children}</p>
  </div>
);
