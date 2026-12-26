"use client";

import "leaflet/dist/leaflet.css";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import styles from "./map.module.css";
import { useTiles } from "./tiles";

export type Point = { latitude: number; longitude: number };
export type MapMark = { id: string; point: Point; label: string; href?: string; tone?: "plan" | "moving" | "done" };
type Props = { marks: MapMark[]; onPick?: (point: Point) => void };

const TASHKENT: Point = { latitude: 41.3111, longitude: 69.2797 };
const toPair = ({ latitude, longitude }: Point): [number, number] => [latitude, longitude];

export function MapView({ marks, onPick }: Props) {
  const t = useTranslations("map");
  const tiles = useTiles();
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ map: LeafletMap; layer: LayerGroup; leaflet: typeof import("leaflet") } | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    let map: LeafletMap | undefined;
    let isGone = false;
    // Leaflet обращается к window, поэтому загружается только в браузере.
    void import("leaflet").then(({ default: leaflet }) => {
      if (isGone || !box.current) return;
      const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
      map = leaflet.map(box.current, { zoomAnimation: !isStill, fadeAnimation: !isStill, markerZoomAnimation: !isStill });
      map.attributionControl.setPrefix(false);
      leaflet
        // Серверу карт сообщается только адрес сайта: без него бесплатные серверы отказывают.
        .tileLayer(tiles, { maxZoom: 19, referrerPolicy: "origin", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>' })
        .on("tileerror", () => setHasFailed(true))
        .on("tileload", () => setHasFailed(false))
        .addTo(map);
      const first = marks[0]?.point;
      map.setView(toPair(first ?? TASHKENT), first ? 15 : 12);
      if (marks.length > 1) map.fitBounds(leaflet.latLngBounds(marks.map((mark) => toPair(mark.point))), { padding: [48, 48], maxZoom: 16 });
      map.on("click", ({ latlng }) => {
        const { lat, lng } = latlng.wrap();
        pick.current?.({ latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) });
      });
      setState({ map, layer: leaflet.layerGroup().addTo(map), leaflet });
    }, () => setHasFailed(true));
    return () => {
      isGone = true;
      map?.remove();
    };
    // Карта создаётся один раз. Точки обновляет следующий эффект.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles]);

  useEffect(() => {
    if (!state) return;
    const { map, layer, leaflet } = state;
    layer.clearLayers();
    for (const { point, label, href, tone = "plan" } of marks) {
      const icon = leaflet.divIcon({ className: `${styles.mark} ${styles[tone]}`, iconSize: [26, 34], iconAnchor: [13, 34], popupAnchor: [0, -30] });
      const marker = leaflet.marker(toPair(point), { icon, title: label, alt: label, keyboard: Boolean(href) }).addTo(layer);
      if (!href) continue;
      const link = document.createElement("a");
      link.href = href;
      link.textContent = label; // Текст, а не HTML: в имени клиента может быть что угодно.
      marker.bindPopup(link);
    }
    if (onPick && marks[0] && !map.getBounds().contains(toPair(marks[0].point))) map.setView(toPair(marks[0].point));
  }, [state, marks, onPick]);

  return (
    <div className={styles.wrap}>
      <div ref={box} className={styles.map} role="region" aria-label={t("label")} data-picking={onPick ? "" : undefined} />
      {hasFailed && <p className={styles.failed} role="status">{t("failed")}</p>}
    </div>
  );
}
