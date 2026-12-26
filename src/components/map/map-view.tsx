"use client";

import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import styles from "./map.module.css";
import { yandexMapsLink, type Point } from "./source";
import { useTiles } from "./tiles";

export type { Point } from "./source";
const TONES = ["plan", "moving", "done", "problem"] as const;
export type MapMark = { id: string; point: Point; label: string; href?: string; tone?: (typeof TONES)[number] };
type Props = { marks: MapMark[]; hasLegend?: boolean; onPick?: (point: Point) => void };

const TASHKENT: Point = { latitude: 41.3111, longitude: 69.2797 };
const toPair = ({ latitude, longitude }: Point): [number, number] => [latitude, longitude];
const toPoint = ({ lat, lng }: { lat: number; lng: number }): Point => ({ latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) });

const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noreferrer">${text}</a>`;
const OSM_CREDIT = `&copy; ${link("https://www.openstreetmap.org/copyright", "OpenStreetMap")}`;

export function MapView({ marks, hasLegend = false, onPick }: Props) {
  const t = useTranslations("map");
  const source = useTiles();
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ map: LeafletMap; layer: LayerGroup; leaflet: typeof import("leaflet") } | null>(null);
  const [view, setView] = useState({ center: marks[0]?.point ?? TASHKENT, zoom: marks[0] ? 15 : 12 });
  const [hasFailed, setHasFailed] = useState(false);
  /** Яндекс не отдал ни одного кусочка: ключ не принят или кончился лимит. */
  const [isYandexDown, setIsYandexDown] = useState(false);
  const isYandex = Boolean(source?.isYandex) && !isYandexDown;
  const url = (isYandex ? source?.url : source?.fallback) ?? "";
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    let map: LeafletMap | undefined;
    let isGone = false;
    let hasTiles = false;
    // Leaflet обращается к window, поэтому загружается только в браузере.
    void import("leaflet").then(({ default: leaflet }) => {
      if (isGone || !box.current) return;
      const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
      map = leaflet.map(box.current, { zoomControl: false, zoomAnimation: !isStill, fadeAnimation: !isStill, markerZoomAnimation: !isStill });
      map.attributionControl.setPrefix(false);
      leaflet.control.zoom({ position: "topright", zoomInTitle: t("zoomIn"), zoomOutTitle: t("zoomOut") }).addTo(map);
      const credit = `&copy; ${link("https://yandex.uz/maps/", t("yandex"))}, ${link("https://yandex.ru/legal/maps_termsofuse", t("terms"))}`;
      const options = { maxZoom: 19, scale: leaflet.Browser.retina ? 2 : 1, attribution: isYandex ? credit : OSM_CREDIT };
      leaflet
        // Серверу карт сообщается только адрес сайта: по нему Яндекс проверяет ключ, а бесплатные серверы без него отказывают.
        .tileLayer(url, { ...options, referrerPolicy: "origin" })
        .on("tileerror", () => (isYandex && !hasTiles ? setIsYandexDown(true) : setHasFailed(true)))
        .on("tileload", () => {
          hasTiles = true;
          setHasFailed(false);
        })
        .addTo(map);
      const first = marks[0]?.point;
      map.setView(toPair(first ?? TASHKENT), first ? 15 : 12);
      if (marks.length > 1) map.fitBounds(leaflet.latLngBounds(marks.map((mark) => toPair(mark.point))), { padding: [48, 48], maxZoom: 16 });
      map.on("click", ({ latlng }) => pick.current?.(toPoint(latlng.wrap())));
      map.on("moveend", () => map && setView({ center: toPoint(map.getCenter().wrap()), zoom: map.getZoom() }));
      setState({ map, layer: leaflet.layerGroup().addTo(map), leaflet });
    }, () => setHasFailed(true));
    return () => {
      isGone = true;
      setState(null);
      map?.remove();
    };
    // Карта создаётся один раз. Точки обновляет следующий эффект.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    if (!state) return;
    const { map, layer, leaflet } = state;
    layer.clearLayers();
    for (const { point, label, href, tone = "plan" } of marks) {
      const icon = leaflet.divIcon({ className: `${styles.mark} ${styles[tone]}`, iconSize: [32, 42], iconAnchor: [16, 40], popupAnchor: [0, -36] });
      const marker = leaflet.marker(toPair(point), { icon, title: label, alt: label, keyboard: Boolean(href) }).addTo(layer);
      if (!href) continue;
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.textContent = label; // Текст, а не HTML: в имени клиента может быть что угодно.
      marker.bindPopup(anchor);
    }
    if (onPick && marks[0] && !map.getBounds().contains(toPair(marks[0].point))) map.setView(toPair(marks[0].point));
  }, [state, marks, onPick]);

  const tones = TONES.filter((tone) => marks.some((mark) => (mark.tone ?? "plan") === tone));
  return (
    <div className={styles.wrap}>
      <div className={styles.frame}>
        <div ref={box} className={styles.map} role="region" aria-label={t("label")} data-picking={onPick ? "" : undefined} data-tinted={isYandex ? undefined : ""} />
        {hasFailed && <p className={styles.failed} role="status">{t("failed")}</p>}
      </div>
      <div className={styles.bar}>
        {hasLegend && (
          <ul className={styles.legend}>
            {tones.map((tone) => (
              <li key={tone} className={styles[tone]}>{t(`tones.${tone}`)}</li>
            ))}
          </ul>
        )}
        <a className={styles.open} href={yandexMapsLink(marks.map((mark) => mark.point), view.center, view.zoom)} target="_blank" rel="noreferrer">
          {t("open")} <ExternalLink size={16} aria-hidden />
        </a>
      </div>
    </div>
  );
}
