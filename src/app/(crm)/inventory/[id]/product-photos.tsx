"use client";

import { ImagePlus, Star, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ActionButton } from "@/components/action-button";
import { callApi } from "@/components/api";
import { FormError } from "@/components/fields";
import styles from "../inventory.module.css";

type Props = { productId: string; name: string; images: { id: string; isMain: boolean }[]; canEdit: boolean };

export function ProductPhotos({ productId, name, images, canEdit }: Props) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function upload(files: File[]) {
    setUploading(true);
    setError("");
    for (const file of files) {
      const result = await callApi(`/products/${productId}/images`, "POST", file, common("networkError"));
      if (!result.ok) {
        setError(result.error.message);
        break;
      }
    }
    setUploading(false);
    router.refresh();
  }

  return (
    <>
      <FormError>{error}</FormError>
      {images.length === 0 && <p className={styles.muted}>{t("noPhotos")}</p>}
      <ul className={styles.gallery}>
        {images.map((image, index) => (
          <li key={image.id} className={image.isMain ? styles.mainPhoto : undefined}>
            {/* Файл уже уменьшен на сервере и закрыт входом, поэтому next/image не нужен. */}
            <img src={`/api/v1/product-images/${image.id}`} alt={t("photo", { name, number: index + 1 })} loading="lazy" />
            {canEdit && (
              <div className={styles.photoActions}>
                {image.isMain ? (
                  <span>{t("mainPhoto")}</span>
                ) : (
                  <ActionButton path={`/product-images/${image.id}`} done={common("saved")} className="" label={t("makeMain")}>
                    <Star size={18} aria-hidden />
                  </ActionButton>
                )}
                <ActionButton path={`/product-images/${image.id}`} method="DELETE" done={common("saved")} confirm className="" label={t("deletePhoto")}>
                  <Trash2 size={18} aria-hidden />
                </ActionButton>
              </div>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div>
          <label className={`button ${styles.upload}`}>
            <ImagePlus size={18} aria-hidden /> {t(uploading ? "uploading" : "addPhoto")}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={uploading}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = ""; // чтобы тот же файл можно было выбрать ещё раз
                void upload(files);
              }}
            />
          </label>
          <p className={styles.muted}>{t("photoHint")}</p>
        </div>
      )}
    </>
  );
}
