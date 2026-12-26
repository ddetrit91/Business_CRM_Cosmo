// Создаёт .env со случайными паролями тестовых сотрудников и ключом шифрования. Существующие значения не трогает.
import { randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// Без похожих символов (0/O, 1/l/I), чтобы пароль было легко перепечатать.
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
const password = () => Array.from({ length: 14 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

const source = readFileSync(existsSync(".env") ? ".env" : ".env.example", "utf8");
let result = source;
const created = {
  SEED_ADMIN_PASSWORD: password,
  SEED_MANAGER_PASSWORD: password,
  SEED_COURIER_PASSWORD: password,
  ENCRYPTION_KEY: () => randomBytes(32).toString("base64"),
};
for (const [name, create] of Object.entries(created)) {
  const line = new RegExp(`^${name}=(.*)$`, "m");
  const match = result.match(line);
  if (!match) result += `\n${name}=${create()}\n`;
  else if (match[1].trim() === "") result = result.replace(line, `${name}=${create()}`);
}

if (result === source && existsSync(".env")) console.log(".env уже заполнен, ничего не изменено");
else {
  writeFileSync(".env", result);
  console.log(".env готов. Пароли тестовых сотрудников — в строках SEED_*");
}
