"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { MapSource } from "./source";

/** Откуда брать карту. `null` — карта выключена. */
const TilesContext = createContext<MapSource | null>(null);
export const useTiles = () => useContext(TilesContext);

export const MapTiles = ({ source, children }: { source: MapSource | null; children: ReactNode }) => <TilesContext value={source}>{children}</TilesContext>;
