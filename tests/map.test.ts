import { describe, expect, it } from "vitest";
import { mapSource, yandexMapsLink } from "@/components/map/source";

describe("карта", () => {
  it("без ключа берёт запасной сервер, с ключом — Яндекс", () => {
    expect(mapSource({})).toMatchObject({ isYandex: false, url: expect.stringContaining("openstreetmap") });
    const yandex = mapSource({ YANDEX_TILES_API_KEY: " key&1 " });
    expect(yandex).toMatchObject({ isYandex: true, fallback: expect.stringContaining("openstreetmap") });
    expect(yandex?.url).toContain("tiles.api-maps.yandex.ru");
    expect(yandex?.url).toContain("projection=web_mercator");
    expect(yandex?.url.endsWith("apikey=key%261")).toBe(true);
  });

  it("off выключает карту даже с ключом", () => {
    expect(mapSource({ MAP_TILES_URL: "off", YANDEX_TILES_API_KEY: "key" })).toBeNull();
  });

  it("в ссылке на Яндекс сначала долгота, потом широта", () => {
    const center = { latitude: 41.3, longitude: 69.2 };
    expect(yandexMapsLink([], center, 12)).toBe("https://yandex.uz/maps/?ll=69.2,41.3&z=12");
    expect(yandexMapsLink([center, { latitude: 41.4, longitude: 69.3 }], center, 15)).toContain("&pt=69.2,41.3~69.3,41.4");
  });
});
