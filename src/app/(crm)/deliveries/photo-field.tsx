"use client";

import { Camera, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo } from "react";
import { callApi, type ApiResult } from "@/components/api";
import { newRepeatKey } from "@/components/use-form";
import styles from "./deliveries.module.css";

/** Ключ у каждого снимка свой: повторная отправка не добавит то же фото ещё раз. */
export type Snapshot = { key: string; file: Blob };
const MAX_PHOTOS = 5;
const MAX_SIDE = 1600;

/** Уменьшает снимок до отправки: на слабой связи 5 МБ с камеры уходят минутами. */
async function shrink(file: File): Promise<Blob> {
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return small && small.size < file.size ? small : file;
  } catch {
    return file; // формат проверит сервер
  }
}

/** Сначала фото, потом сама запись: без фото сервер не примет передачу другому человеку. */
export async function uploadPhotos(deliveryId: string, photos: Snapshot[], networkError: string, employeeId?: string): Promise<ApiResult<unknown>> {
  for (const { key, file } of photos) {
    const result = await callApi(`/deliveries/${deliveryId}/photos`, "POST", file, networkError, key, employeeId);
    if (!result.ok) return result;
  }
  return { ok: true, data: null };
}

/** `uploaded` — сколько фото уже на сервере: они остаются, даже если саму запись не приняли. */
type Props = { photos: Snapshot[]; uploaded: number; isNeeded: boolean; error?: string; onChange: (photos: Snapshot[]) => void };

export function PhotoField({ photos, uploaded, isNeeded, error, onChange }: Props) {
  const t = useTranslations("delivery");
  const previews = useMemo(() => photos.map((photo) => ({ ...photo, url: URL.createObjectURL(photo.file) })), [photos]);
  useEffect(() => () => previews.forEach((preview) => URL.revokeObjectURL(preview.url)), [previews]);

  return (
    <div className={styles.photoField}>
      <strong>{t("photo")}</strong>
      <p className={error ? styles.wrong : undefined} role={error ? "alert" : undefined}>
        {error ?? `${isNeeded && uploaded === 0 ? `${t("photoNeeded")} ` : ""}${t("photoHint")}`}
      </p>
      {previews.length > 0 && (
        <ul className={styles.photos}>
          {previews.map((preview, index) => (
            <li key={preview.key}>
              <img src={preview.url} alt={t("photoAlt", { number: index + 1 })} />
              <button type="button" aria-label={t("removePhoto", { number: index + 1 })} onClick={() => onChange(photos.filter((photo) => photo.key !== preview.key))}>
                <X size={18} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {photos.length + uploaded < MAX_PHOTOS && (
        <label className={`button ${styles.camera}`}>
          <Camera size={18} aria-hidden /> {t("addPhoto")}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = ""; // чтобы то же фото можно было выбрать ещё раз
              if (file) onChange([...photos, { key: newRepeatKey(), file: await shrink(file) }]);
            }}
          />
        </label>
      )}
    </div>
  );
}
