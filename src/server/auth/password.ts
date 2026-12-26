import { hash, verify } from "@node-rs/argon2";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

// Argon2id — алгоритм по умолчанию в библиотеке. Параметры из рекомендаций OWASP.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, OPTIONS);

let decoyHash: Promise<string> | undefined;

/** Без хеша тратит столько же времени: по скорости ответа нельзя узнать, есть ли такой логин. */
export async function verifyPassword(passwordHash: string | undefined, password: string) {
  decoyHash ??= hashPassword("decoy");
  const matches = await verify(passwordHash ?? (await decoyHash), password);
  return passwordHash !== undefined && matches;
}
