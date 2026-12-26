import { existsSync } from "node:fs";
import { getConnection } from "../src/server/db/client";

if (existsSync(".env")) process.loadEnvFile(".env");
// Структуру меняют через прямое соединение: общий пул Neon для этого не подходит.
if (process.env.DATABASE_URL?.trim() && process.env.DATABASE_URL_UNPOOLED?.trim()) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;

const connection = await getConnection();
await connection.migrate();
await connection.close();
console.log("База обновлена");
