import type { ReactNode } from "react";
import styles from "./assistant.module.css";

/** Из оформления понимает только абзацы, списки и жирный. Ссылки и разметка из ответа остаются обычным текстом. */
export function AnswerText({ text }: { text: string }) {
  const blocks: { isList: boolean; lines: string[] }[] = [];
  let isNew = true;
  for (const line of text.split("\n").map((value) => value.trim())) {
    if (!line) {
      isNew = true;
      continue;
    }
    const item = line.match(/^(?:[-•*]|\d+[.)])\s+(.*)$/)?.[1];
    const isList = item !== undefined;
    const last = blocks.at(-1);
    // Между пунктами списка модель может оставить пустую строку: список от этого не прерывается.
    if (last && last.isList === isList && (isList || !isNew)) last.lines.push(item ?? line);
    else blocks.push({ isList, lines: [item ?? line] });
    isNew = false;
  }
  return (
    <div className={styles.answer}>
      {blocks.map((block, index) =>
        block.isList ? (
          <ul key={index}>
            {block.lines.map((line, number) => (
              <li key={number}>{bold(line)}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>{bold(block.lines.join(" "))}</p>
        ),
      )}
    </div>
  );
}

const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/).map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part));
