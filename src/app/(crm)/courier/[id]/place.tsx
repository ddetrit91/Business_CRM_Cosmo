"use client";

import { MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { MapView, type Point } from "@/components/map/map-view";
import { useTiles } from "@/components/map/tiles";

/** Карта открывается по кнопке, чтобы не тратить мобильный интернет. */
export function Place({ point, label }: { point: Point; label: string }) {
  const t = useTranslations("map");
  const tiles = useTiles();
  const [isOpen, setIsOpen] = useState(false);
  if (!tiles) return null;
  return (
    <>
      <button type="button" className="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <MapPin size={20} aria-hidden /> {t(isOpen ? "hide" : "show")}
      </button>
      {isOpen && <MapView marks={[{ id: "place", point, label }]} />}
    </>
  );
}
