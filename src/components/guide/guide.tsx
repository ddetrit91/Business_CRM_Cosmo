"use client";

import { ChevronLeft, CircleHelp, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import styles from "./guide.module.css";
import { GUIDE_PAGES, guideFor } from "./pages";

const STORAGE = "crm_guide";
const CHANGED = "crm-guide";
const PHONE = "(max-width: 860px)";
const GAP = 14;
const EDGE = 16;

const subscribe = (notify: () => void) => {
  window.addEventListener(CHANGED, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(CHANGED, notify);
    window.removeEventListener("storage", notify);
  };
};
let fallback = false; // хранилище браузера может быть закрыто настройками
function isGuideOn() {
  try {
    return localStorage.getItem(STORAGE) === "on";
  } catch {
    return fallback;
  }
}
function switchGuide(isOn: boolean) {
  fallback = isOn;
  try {
    localStorage.setItem(STORAGE, isOn ? "on" : "off");
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
}

const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((node) => node.getClientRects().length > 0);

/** Следующий раздел берётся из меню: там уже только доступные этому сотруднику. */
function nextSection() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('[data-guide="menu"] a')];
  const index = links.findIndex((link) => link.hasAttribute("aria-current"));
  const link = index < 0 ? undefined : links[index + 1];
  return link && { href: link.getAttribute("href")!, name: link.querySelector("span")?.textContent ?? "" };
}

type Step = { id: string; target: string };
type View = { steps: readonly Step[]; index: number; isHidden: boolean };
const START: View = { steps: [], index: -1, isHidden: false };

/**
 * Подсказки для новичка. Включаются кнопкой и дальше сами рассказывают о каждом открытом разделе,
 * пока их не выключат. Страница под ними остаётся рабочей: можно сразу нажимать то, о чём написано.
 */
export function Guide({ isBesideAssistant }: { isBesideAssistant: boolean }) {
  const t = useTranslations("guide");
  const path = usePathname();
  const isOn = useSyncExternalStore(subscribe, isGuideOn, () => false);
  const page = guideFor(path);
  const [view, setView] = useState(START);
  const [shownPath, setShownPath] = useState(path);
  const [next, setNext] = useState<ReturnType<typeof nextSection>>();
  // Открыли другой раздел — рассказ начинается заново.
  if (shownPath !== path) {
    setShownPath(path);
    setView(START);
  }
  const step = view.steps[view.index];
  const isShown = isOn && !!page && !view.isHidden;
  const isLast = view.index >= 0 && view.index === view.steps.length - 1;
  // Пока раздел загружается, показывать ещё нечего: `null`.
  const [hasSteps, setHasSteps] = useState<boolean | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const target = step?.target;
  const place = useCallback(() => {
    if (!card.current || !page) return;
    setHasSteps(visible("main h1") ? GUIDE_PAGES[page].steps.some((item) => visible(item.target)) : null);
    const spot = target ? visible(target)?.getBoundingClientRect() : undefined;
    put(card.current, ring.current, spot);
  }, [page, target]);

  useEffect(() => {
    if (!isShown) return;
    const node = target ? visible(target) : undefined;
    const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (node && getComputedStyle(node).position !== "fixed") node.scrollIntoView({ block: matchMedia(PHONE).matches ? "start" : "center", behavior: isCalm ? "auto" : "smooth" });
    place();
    const watcher = new ResizeObserver(place);
    watcher.observe(document.body);
    if (card.current) watcher.observe(card.current);
    // Содержимое раздела приходит частями: место, о котором речь, может появиться или сдвинуться.
    const content = new MutationObserver(place);
    const main = document.querySelector("main");
    if (main) content.observe(main, { childList: true, subtree: true });
    window.addEventListener("scroll", place, { passive: true, capture: true });
    window.addEventListener("resize", place);
    return () => {
      watcher.disconnect();
      content.disconnect();
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
    };
  }, [isShown, target, place]);

  // Нажатая кнопка могла смениться ссылкой или исчезнуть: без этого клавиатура теряет карточку.
  useEffect(() => {
    if (view.index >= 0 && document.activeElement === document.body) card.current?.focus({ preventScroll: true });
  }, [view.index]);

  if (!page) return null;

  function begin() {
    switchGuide(true);
    setView(START);
    requestAnimationFrame(() => card.current?.focus());
  }
  function forward() {
    // Что есть на экране, известно только сейчас: списки приходят позже заголовка, а часть кнопок видна не всем.
    const steps = view.index < 0 ? GUIDE_PAGES[page!].steps.filter((item) => visible(item.target)) : view.steps;
    if (view.index + 1 >= steps.length) return hide();
    if (view.index + 2 >= steps.length) setNext(nextSection());
    setView({ ...view, steps, index: view.index + 1 });
  }
  function hide() {
    setView({ ...view, isHidden: true });
    requestAnimationFrame(() => button.current?.focus()); // до перерисовки кнопка ещё спрятана
  }
  function stop() {
    switchGuide(false);
    requestAnimationFrame(() => button.current?.focus()); // до перерисовки кнопка ещё спрятана
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") hide();
  }

  const text = (name: string) => t(`pages.${page}.${name}` as Parameters<typeof t>[0]);
  return (
    <>
      <button ref={button} type="button" className={styles.open} data-beside={isBesideAssistant && page !== "assistant"} hidden={isShown} aria-label={t("open")} title={t("open")} onClick={begin}>
        <CircleHelp size={22} aria-hidden /> <span>{t("open")}</span>
      </button>
      {isShown && (
        <>
          <div ref={ring} className={styles.ring} hidden={!step} aria-hidden />
          <div ref={card} role="dialog" aria-labelledby={titleId} tabIndex={-1} className={styles.card} style={{ "--share": step ? (view.index + 1) / view.steps.length : 0 } as CSSProperties} onKeyDown={onKeyDown}>
            <header>
              <h2 id={titleId}>{text("title")}</h2>
              <button type="button" aria-label={t("hide")} title={t("hide")} onClick={hide}>
                <X size={20} aria-hidden />
              </button>
            </header>
            <p aria-live="polite">{text(step ? step.id : "about")}</p>
            {step && <span className={styles.progress} aria-hidden />}
            <footer>
              <button type="button" className={styles.stop} onClick={stop}>{t("stop")}</button>
              <div>
                {view.index > 0 && (
                  <button type="button" className={`button ${styles.back}`} aria-label={t("back")} title={t("back")} onClick={() => setView({ ...view, index: view.index - 1 })}>
                    <ChevronLeft size={20} aria-hidden />
                  </button>
                )}
                {isLast && next ? (
                  <Link href={next.href} className="button primary">{t("section", { name: next.name })}</Link>
                ) : (
                  <button type="button" className="button primary" disabled={!step && hasSteps === null} onClick={forward}>{t(isLast || (!step && hasSteps === false) ? "done" : step ? "next" : "show")}</button>
                )}
              </div>
            </footer>
          </div>
        </>
      )}
    </>
  );
}

/** Ставит рамку на место, о котором речь, а карточку — рядом, чтобы она его не закрывала. На телефоне карточка всегда внизу. */
function put(card: HTMLElement, ring: HTMLElement | null, spot: DOMRect | undefined) {
  if (ring) ring.style.display = spot ? "" : "none";
  if (ring && spot) {
    const top = Math.max(spot.top - 6, 4);
    const left = Math.max(spot.left - 6, 4);
    ring.style.top = `${top}px`;
    ring.style.left = `${left}px`;
    ring.style.width = `${Math.max(Math.min(spot.right + 6, innerWidth - 4) - left, 0)}px`;
    ring.style.height = `${Math.max(Math.min(spot.bottom + 6, innerHeight - 4) - top, 0)}px`;
  }
  const { offsetWidth: width, offsetHeight: height } = card;
  if (matchMedia(PHONE).matches) {
    // Нижнюю часть экрана занимает карточка. Если место, о котором речь, там же (меню, значок), она уходит наверх.
    const isLow = !!spot && spot.top > innerHeight - height - 100;
    card.style.top = isLow ? "12px" : "";
    card.style.bottom = isLow ? "auto" : "";
    card.style.left = "";
    return;
  }
  const clamp = (value: number, max: number) => Math.min(Math.max(value, EDGE), Math.max(max, EDGE));
  let top = innerHeight - height - 24;
  let left = innerWidth - width - 24;
  if (spot) {
    const isTall = spot.height > innerHeight - 2 * (height + GAP);
    left = clamp(spot.left, innerWidth - width - EDGE);
    if (spot.bottom + GAP + height + EDGE <= innerHeight) top = spot.bottom + GAP;
    else if (spot.top - GAP - height >= EDGE) top = spot.top - GAP - height;
    else if (spot.right + GAP + width + EDGE <= innerWidth) [left, top] = [spot.right + GAP, clamp(isTall ? innerHeight / 3 : spot.top, innerHeight - height - EDGE)];
    else if (spot.left - GAP - width >= EDGE) [left, top] = [spot.left - GAP - width, clamp(spot.top, innerHeight - height - EDGE)];
    else [left, top] = [innerWidth - width - 24, innerHeight - height - 24];
  }
  card.style.bottom = "auto";
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}
