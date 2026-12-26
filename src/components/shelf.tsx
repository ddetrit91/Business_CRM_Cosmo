"use client";

import { motion, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import styles from "./shelf.module.css";

const MAX_TILT = 9;

/** Жидкость шире сосуда, чтобы при наклоне не открылись углы. */
const LIQUIDS = [
  { clip: "shelf-bottle", x: 22, width: 54, y: 104, fill: "#e39a2d", top: "#f6c57c" },
  { clip: "shelf-cone", x: 118, width: 86, y: 112, fill: "#d77fb3", top: "#f0b4dc" },
  { clip: "shelf-tube", x: 222, width: 28, y: 78, fill: "#82d3bc", top: "#c4efe1" },
] as const;

const Vessels = () => (
  <>
    <rect x="22" y="74" width="54" height="84" rx="13" />
    <rect x="40" y="58" width="18" height="18" rx="3" />
    <path d="M150 52h22v34l30 58a10 10 0 0 1-9 14h-64a10 10 0 0 1-9-14l30-58z" />
    <rect x="222" y="44" width="28" height="114" rx="14" />
    <rect x="264" y="104" width="62" height="54" rx="11" />
  </>
);

/** Главный показатель рядом с полкой сосудов. Жидкость колышется вслед за указателем. */
export function ShelfPanel({ className, children }: { className?: string; children: ReactNode }) {
  const isStill = useReducedMotion();
  const tilt = useSpring(0, { stiffness: 90, damping: 5, mass: 1.1 });
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);

  function slosh(event: PointerEvent) {
    if (isStill) return;
    tilt.set(Math.max(-MAX_TILT, Math.min(MAX_TILT, event.movementX * 0.7)));
    clearTimeout(settle.current);
    settle.current = setTimeout(() => tilt.set(0), 60);
  }

  return (
    <div className={className} onPointerMove={slosh}>
      {children}
      <svg viewBox="0 0 340 176" className={styles.shelf} aria-hidden>
        <clipPath id="shelf-bottle"><rect x="22" y="74" width="54" height="84" rx="13" /></clipPath>
        <clipPath id="shelf-cone"><path d="M150 52h22v34l30 58a10 10 0 0 1-9 14h-64a10 10 0 0 1-9-14l30-58z" /></clipPath>
        <clipPath id="shelf-tube"><rect x="222" y="44" width="28" height="114" rx="14" /></clipPath>
        <clipPath id="shelf-jar"><rect x="264" y="104" width="62" height="54" rx="11" /></clipPath>
        <g className={styles.glass}><Vessels /></g>
        {LIQUIDS.map(({ clip, x, width, y, fill, top }) => (
          <g key={clip} clipPath={`url(#${clip})`}>
            <motion.g style={{ rotate: tilt, originX: 0.5, originY: 0 }}>
              <rect x={x - 30} y={y} width={width + 60} height="90" fill={fill} />
              <rect x={x - 30} y={y} width={width + 60} height="5" fill={top} />
            </motion.g>
          </g>
        ))}
        <g fill="#f0b4dc">
          <circle cx="152" cy="134" r="4" />
          <circle cx="170" cy="144" r="3" />
          <circle cx="163" cy="125" r="2.5" />
        </g>
        <path d="M264 126q15-12 31-2t31-4v44h-62z" fill="#f3e4ee" clipPath="url(#shelf-jar)" />
        <rect x="260" y="88" width="70" height="18" rx="6" fill="#e59acb" />
        <path d="M42 46V26a7 7 0 0 1 14 0v20z" fill="#c9789f" />
        <rect x="37" y="46" width="24" height="14" rx="4" fill="#f3e9f4" />
        <rect x="146" y="44" width="30" height="10" rx="4" fill="#f3e9f4" />
        <g fill="#fff" opacity="0.35">
          <rect x="30" y="88" width="4" height="50" rx="2" />
          <rect x="229" y="60" width="4" height="74" rx="2" />
          <rect x="273" y="114" width="4" height="32" rx="2" />
        </g>
        <circle cx="99" cy="150" r="8" fill="#e39a2d" />
        <circle cx="99" cy="150" r="3" fill="#f6c57c" />
        <rect x="8" y="158" width="324" height="9" rx="4.5" fill="#8a5f97" />
      </svg>
    </div>
  );
}
