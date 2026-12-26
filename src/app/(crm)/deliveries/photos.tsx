import { useTranslations } from "next-intl";
import styles from "./deliveries.module.css";

export function DeliveryPhotos({ ids }: { ids: string[] }) {
  const t = useTranslations("delivery");
  if (ids.length === 0) return null;
  return (
    <ul className={styles.photos}>
      {ids.map((id, index) => (
        <li key={id}>
          <a href={`/api/v1/delivery-photos/${id}`} target="_blank" rel="noreferrer">
            {/* Файл уменьшен на сервере и закрыт входом, поэтому next/image не нужен. */}
            <img src={`/api/v1/delivery-photos/${id}`} alt={t("photoAlt", { number: index + 1 })} loading="lazy" />
          </a>
        </li>
      ))}
    </ul>
  );
}
