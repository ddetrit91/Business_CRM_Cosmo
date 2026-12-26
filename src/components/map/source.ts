export type Point = { latitude: number; longitude: number };
export type MapSource = { url: string; isYandex: boolean; fallback: string };

const OPEN_STREET_MAP = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const YANDEX = "https://tiles.api-maps.yandex.ru/v1/tiles/?lang=ru_RU&l=map&projection=web_mercator&x={x}&y={y}&z={z}&scale={scale}";

/**
 * Откуда брать карту. С ключом — Яндекс (Tiles API), без него или если он не отвечает — запасной сервер.
 * `MAP_TILES_URL=off` выключает карту совсем.
 */
export function mapSource(env: Record<string, string | undefined>): MapSource | null {
  const fallback = env.MAP_TILES_URL?.trim() || OPEN_STREET_MAP;
  if (fallback === "off") return null;
  const key = env.YANDEX_TILES_API_KEY?.trim();
  return key ? { url: `${YANDEX}&apikey=${encodeURIComponent(key)}`, isYandex: true, fallback } : { url: fallback, isYandex: false, fallback };
}

/** Те же точки на сайте Яндекс Карт. Уходят только координаты: ни имени, ни адреса. */
export function yandexMapsLink(points: Point[], center: Point, zoom: number) {
  const toText = ({ latitude, longitude }: Point) => `${longitude},${latitude}`;
  const marks = points.length > 0 ? `&pt=${points.map(toText).join("~")}` : "";
  return `https://yandex.uz/maps/?ll=${toText(center)}&z=${zoom}${marks}`;
}
