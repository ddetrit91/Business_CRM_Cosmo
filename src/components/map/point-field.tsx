"use client";

import { MapPin, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { TextField } from "../fields";
import styles from "./map.module.css";
import { MapView, type Point } from "./map-view";
import { useTiles } from "./tiles";

const toText = (point: Point | null) => (point ? `${point.latitude}, ${point.longitude}` : "");

/** Непонятный текст нельзя молча превратить в «точки нет»: сервер такую форму не примет. */
const WRONG: Point = { latitude: Number.NaN, longitude: Number.NaN };

/** «41.31, 69.28» → точка. Такую строку дают и карты, если скопировать координаты места. */
function parse(text: string): Point | null {
  const [latitude, longitude, ...rest] = text.split(/[,;\s]+/).filter(Boolean).map(Number);
  if (latitude === undefined || longitude === undefined || rest.length > 0) return null;
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

type Props = { value: Point | null; error?: string; onChange: (point: Point | null) => void };

const read = (text: string) => (text.trim() === "" ? null : (parse(text) ?? { ...WRONG }));

/** Точка на карте: координатами или нажатием на место. Карта загружается, только когда её открыли. */
export function PointField({ value, error, onChange }: Props) {
  const t = useTranslations("map");
  const hasMap = useTiles() !== null;
  /** Что набрано в поле. Действует, пока точку не сменили иначе: нажатием на карту или выбором другого адреса. */
  const [draft, setDraft] = useState<{ text: string; point: Point | null } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const isWrong = value !== null && Number.isNaN(value.latitude);
  const marks = useMemo(() => (value && !isWrong ? [{ id: "point", point: value, label: t("point") }] : []), [value, isWrong, t]);
  return (
    <div className={styles.field}>
      <TextField
        label={t("point")}
        hint={t("pointHint")}
        error={isWrong ? t("pointInvalid") : error}
        inputMode="text"
        value={draft && draft.point === value ? draft.text : toText(value)}
        onChange={(event) => {
          const point = read(event.target.value);
          setDraft({ text: event.target.value, point });
          onChange(point);
        }}
        onBlur={() => !isWrong && setDraft(null)}
      />
      <div className={styles.buttons}>
        {hasMap && (
          <button type="button" className="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
            <MapPin size={18} aria-hidden /> {t(isOpen ? "hide" : "choose")}
          </button>
        )}
        {value && (
          <button
            type="button"
            className="button"
            onClick={() => {
              setDraft(null);
              onChange(null);
            }}
          >
            <X size={18} aria-hidden /> {t("clear")}
          </button>
        )}
      </div>
      {isOpen && (
        <>
          <p className={styles.note}>{t("tap")}. {t("privacy")}</p>
          <MapView
            marks={marks}
            onPick={(point) => {
              setDraft(null);
              onChange(point);
            }}
          />
        </>
      )}
    </div>
  );
}
