"use client";

import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import styles from "./fields.module.css";
import { formatNumber } from "./format";

type FieldProps = { label: string; hint?: string; error?: string };
type ControlProps = { id: string; "aria-invalid"?: true; "aria-describedby"?: string };

export function Field({ label, hint, error, children }: FieldProps & { children: (control: ControlProps) => ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": note ? `${id}-note` : undefined })}
      {note && (
        <p id={`${id}-note`} className={error ? styles.error : styles.hint}>
          {note}
        </p>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, ...input }: FieldProps & ComponentProps<"input">) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => <input className={styles.control} {...input} {...control} />}
    </Field>
  );
}

export function PasswordField({ label, hint, error, action, ...input }: FieldProps & ComponentProps<"input"> & { action?: ReactNode }) {
  const t = useTranslations("common");
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <div className={styles.withAction}>
          <div className={styles.password}>
            <input
              className={styles.control}
              autoCapitalize="none"
              spellCheck={false}
              {...input}
              {...control}
              type={visible ? "text" : "password"}
            />
            <button
              type="button"
              className={styles.eye}
              aria-label={t(visible ? "hidePassword" : "showPassword")}
              onClick={() => setVisible(!visible)}
            >
              <Icon size={18} aria-hidden />
            </button>
          </div>
          {action}
        </div>
      )}
    </Field>
  );
}

export function SelectField({ label, hint, error, children, ...select }: FieldProps & ComponentProps<"select">) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <select className={styles.control} {...select} {...control}>
          {children}
        </select>
      )}
    </Field>
  );
}

export function TextAreaField({ label, hint, error, ...textarea }: FieldProps & ComponentProps<"textarea">) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => <textarea className={styles.control} rows={3} {...textarea} {...control} />}
    </Field>
  );
}

type NumberFieldProps = FieldProps & Omit<ComponentProps<"input">, "value" | "onChange"> & { value: string; onChange: (value: string) => void };

/** Целое число. Пока поле не редактируют, разряды разделены: 1 250 000. */
export function NumberField({ label, hint, error, value, onChange, ...input }: NumberFieldProps) {
  const [editing, setEditing] = useState(false);
  return (
    <TextField
      label={label}
      hint={hint}
      error={error}
      inputMode="numeric"
      {...input}
      value={editing || !value ? value : formatNumber(Number(value))}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 12))}
    />
  );
}

/** Пустое поле отправляется как null, чтобы сервер попросил его заполнить, а не принял за ноль. */
export const toNumber = (value: string) => (value === "" ? null : Number(value));

export function CheckField({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={styles.check}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={hint && `${id}-note`}
        onChange={(event) => onChange(event.target.checked)}
      />
      <label htmlFor={id}>{label}</label>
      {hint && <p id={`${id}-note`} className={styles.hint}>{hint}</p>}
    </div>
  );
}

export function FormError({ children }: { children?: ReactNode }) {
  return (
    <div role="alert" className={styles.formErrorSlot}>
      {children && <p className={styles.formError}>{children}</p>}
    </div>
  );
}
