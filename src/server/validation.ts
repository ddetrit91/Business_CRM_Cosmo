import { z } from "zod";
import type { ErrorCode } from "./errors";

const MAX_MONEY = 10_000_000_000;
const MAX_QUANTITY = 1_000_000;
const code = (value: ErrorCode) => value;

export const money = z.number(code("required")).int(code("whole_number")).min(0, code("not_negative")).max(MAX_MONEY, code("too_big"));
export const count = z.number(code("required")).int(code("whole_number")).min(0, code("not_negative")).max(MAX_QUANTITY, code("too_big"));
export const quantity = z.number(code("required")).int(code("whole_number")).min(1, code("quantity_min")).max(MAX_QUANTITY, code("too_big"));

export const text = (min: number, max: number, short: ErrorCode = "required") =>
  z.string(code("required")).trim().min(min, short).max(max, code("too_long"));

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

/** Пустая строка очищает поле. */
export const optionalText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max, code("too_long")).nullable());
export const day = z.iso.date(code("date_invalid"));
export const optionalDay = z.preprocess(emptyToNull, day.nullable());

/** «90 123-45-67», «+998 (90) 1234567» → +998901234567. */
export const phone = z.string(code("required")).transform((value, ctx) => {
  const digits = value.replace(/\D/g, "");
  const full = digits.length === 9 ? `998${digits}` : digits;
  if (/^998\d{9}$/.test(full) && !/[^\d\s()+.-]/.test(value)) return `+${full}`;
  ctx.addIssue({ code: "custom", message: code(value.trim() ? "phone_format" : "required") });
  return z.NEVER;
});
export const optionalPhone = z.preprocess(emptyToNull, phone.nullable());

export const page = z.coerce.number().int().min(1).max(100_000).catch(1);
export const search = z.string().trim().max(100).catch("");

/** Точка на карте. Обе координаты приходят вместе или не приходят совсем. */
export const point = z
  .object({ latitude: z.number(code("invalid_value")).min(-90, code("invalid_value")).max(90, code("invalid_value")), longitude: z.number(code("invalid_value")).min(-180, code("invalid_value")).max(180, code("invalid_value")) })
  .nullable()
  .default(null);
export const toColumns = (value: z.infer<typeof point>) => ({ latitude: value?.latitude ?? null, longitude: value?.longitude ?? null });
export const toPoint = ({ latitude, longitude }: { latitude: number | null; longitude: number | null }) =>
  latitude === null || longitude === null ? null : { latitude, longitude };

/** База отдаёт id строчными буквами, поэтому приводим к ним и чужие значения. */
export const id = z.uuid({ error: ({ input }) => code(input ? "invalid_value" : "required") }).toLowerCase();
export const isId = (value: string) => z.uuid().safeParse(value).success;
