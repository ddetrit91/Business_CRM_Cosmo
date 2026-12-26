import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

/** 32 байта в base64. Без ключа календарь не подключить, а при его замене подключать придётся заново. */
function key() {
  const value = Buffer.from(process.env.ENCRYPTION_KEY?.trim() ?? "", "base64");
  if (value.length !== 32) throw new Error("ENCRYPTION_KEY в .env должен быть строкой base64 из 32 байт. Её создаёт npm run setup");
  return value;
}

export function hasEncryptionKey() {
  return Buffer.from(process.env.ENCRYPTION_KEY?.trim() ?? "", "base64").length === 32;
}

export function encrypt(text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function decrypt(value: string) {
  const all = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), all.subarray(0, 12));
  decipher.setAuthTag(all.subarray(12, 28));
  return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString("utf8");
}

/** Подпись для адресов, которые открывают без входа. */
export const sign = (text: string) => createHmac("sha256", key()).update(text).digest("base64url");
