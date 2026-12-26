import type { CSSProperties } from "react";
import styles from "./flow.module.css";

type Props = { label: string; steps: { key: string; label: string }[]; current: string };

/** Трубка, по которой течёт заказ или возврат. Жидкость доходит до текущего этапа. */
export function Flow({ label, steps, current }: Props) {
  const position = steps.findIndex((step) => step.key === current);
  if (position < 0) return null;
  return (
    <ol data-guide="flow" className={styles.flow} aria-label={label} style={{ "--steps": steps.length } as CSSProperties}>
      {steps.map(({ key, label: name }, index) => (
        <li key={key} data-state={index < position ? "done" : index === position ? "current" : "next"} aria-current={index === position ? "step" : undefined}>
          {name}
        </li>
      ))}
    </ol>
  );
}
