"use client";

import { PackageCheck, PackageX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import type { ApiError } from "@/components/api";
import { Drawer } from "@/components/drawer";
import { DrawerButton } from "@/components/drawer-button";
import { NumberField, SelectField, TextAreaField, TextField } from "@/components/fields";
import { formatNumber } from "@/components/format";
import { useToast } from "@/components/toast";
import { newRepeatKey } from "@/components/use-form";
import { REASONS } from "../../deliveries/drawers";
import { PhotoField, type Snapshot } from "../../deliveries/photo-field";
import styles from "../courier.module.css";
import { useOutbox } from "../outbox";
import type { Job } from "../outbox-store";

type Props = { deliveryId: string; orderNumber: string; toCollect: number; uploaded: number };
type FormProps = Props & { onClose: () => void };

/** Две главные кнопки внизу экрана, под большим пальцем. */
export function ResultPanel(props: Props) {
  const t = useTranslations("courier");
  const words = useTranslations("delivery");
  const { jobs } = useOutbox();
  if (jobs.some((job) => job.deliveryId === props.deliveryId && !job.problem)) return <p className={styles.waiting}>{t("waitingOne")}</p>;
  return (
    <div data-guide="result" className={styles.result}>
      <DrawerButton label={t("done")} icon={<PackageCheck size={22} aria-hidden />} className="button primary">
        {(close) => <DoneDrawer {...props} onClose={close} />}
      </DrawerButton>
      <DrawerButton label={words("fail")} icon={<PackageX size={22} aria-hidden />}>
        {(close) => <NotDoneDrawer {...props} onClose={close} />}
      </DrawerButton>
    </div>
  );
}

/** Отправляет результат сразу или оставляет его на телефоне до появления связи. */
function useResult({ deliveryId, orderNumber }: Props, action: Job["action"]) {
  const t = useTranslations("courier");
  const router = useRouter();
  const toast = useToast();
  const outbox = useOutbox();
  const key = useRef<string>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(body: Record<string, unknown>, photos: Snapshot[] = []) {
    setPending(true);
    key.current ??= newRepeatKey();
    const outcome = await outbox.submit({ key: key.current, deliveryId, orderNumber, action, body, photos });
    setPending(false);
    if (outcome.state === "rejected") {
      setError(outcome.error);
      return false;
    }
    // Без связи переход открыл бы страницу ошибки браузера, поэтому остаёмся на месте. О сохранённой записи говорит плашка сверху.
    if (outcome.state === "sent") {
      toast(t("sent"));
      router.push("/courier");
      router.refresh();
    }
    return true;
  }
  return { submit, pending, error: error?.message, fields: error?.fields ?? {} };
}

function DoneDrawer({ onClose, ...props }: FormProps) {
  const { toCollect, uploaded } = props;
  const t = useTranslations("courier");
  const words = useTranslations("delivery");
  const orders = useTranslations("orders");
  const common = useTranslations("common");
  const { submit, pending, error, fields } = useResult(props, "complete");
  const [isOther, setIsOther] = useState(false);
  const [name, setName] = useState("");
  const [received, setReceived] = useState(String(toCollect || ""));
  const [method, setMethod] = useState("cash");
  const [comment, setComment] = useState("");
  const [photos, setPhotos] = useState<Snapshot[]>([]);
  const [photoError, setPhotoError] = useState("");
  const errors = useTranslations("errors");

  async function send() {
    // Проверяем до отправки: без связи сервер не подскажет, что фото забыли.
    if (isOther && photos.length + uploaded === 0) {
      setPhotoError(errors("photo_required"));
      return false;
    }
    return submit(
      { recipientType: isOther ? "other" : "client", recipientName: isOther ? name : null, received: toCollect > 0 ? Number(received) : 0, method, comment },
      photos,
    );
  }

  return (
    <Drawer title={t("doneTitle")} submitLabel={t("done")} pending={pending} error={error} onSubmit={send} onClose={onClose}>
      <div className={styles.choice} role="group" aria-label={t("doneTitle")}>
        <button type="button" aria-pressed={!isOther} onClick={() => setIsOther(false)}>{t("client")}</button>
        <button type="button" aria-pressed={isOther} onClick={() => setIsOther(true)}>{t("other")}</button>
      </div>
      {isOther && <TextField label={orders("recipientName")} value={name} error={fields.recipientName} onChange={(event) => setName(event.target.value)} />}
      {toCollect > 0 && (
        <>
          <NumberField label={t("received")} hint={orders("toCollect", { value: common("money", { value: formatNumber(toCollect) }) })} error={fields.received} value={received} onChange={setReceived} />
          <SelectField label={orders("method")} value={method} onChange={(event) => setMethod(event.target.value)}>
            <option value="cash">{orders("methods.cash")}</option>
            <option value="card_terminal">{orders("methods.card_terminal")}</option>
          </SelectField>
        </>
      )}
      <PhotoField
        photos={photos}
        uploaded={uploaded}
        isNeeded={isOther}
        error={photoError || fields.photo}
        onChange={(next) => {
          setPhotos(next);
          setPhotoError("");
        }}
      />
      <TextAreaField label={words("comment")} value={comment} error={fields.comment} onChange={(event) => setComment(event.target.value)} />
    </Drawer>
  );
}

function NotDoneDrawer({ onClose, ...props }: FormProps) {
  const t = useTranslations("delivery");
  const errors = useTranslations("errors");
  const { submit, pending, error, fields } = useResult(props, "fail");
  const [reason, setReason] = useState<(typeof REASONS)[number]>("no_answer");
  const [comment, setComment] = useState("");
  const [missing, setMissing] = useState(false);
  return (
    <Drawer
      title={t("failTitle")}
      submitLabel={t("failSubmit")}
      pending={pending}
      error={error}
      onSubmit={async () => {
        const isEmpty = reason === "other" && !comment.trim();
        setMissing(isEmpty);
        return isEmpty ? false : submit({ reason, comment });
      }}
      onClose={onClose}
    >
      <div className={styles.choice} role="group" aria-label={t("failReason")}>
        {REASONS.map((value) => (
          <button key={value} type="button" aria-pressed={reason === value} onClick={() => setReason(value)}>{t(`reasons.${value}`)}</button>
        ))}
      </div>
      <TextAreaField label={t("comment")} value={comment} error={missing ? errors("required") : fields.comment} onChange={(event) => setComment(event.target.value)} />
      <p>{t("keepGoods")}</p>
    </Drawer>
  );
}
