"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Адрес сервера карт из `MAP_TILES_URL`. Пусто — карта выключена. */
const TilesContext = createContext("");
export const useTiles = () => useContext(TilesContext);

export const MapTiles = ({ url, children }: { url: string; children: ReactNode }) => <TilesContext value={url}>{children}</TilesContext>;
