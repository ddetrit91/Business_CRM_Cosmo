import { existsSync } from "node:fs";
import { getConnection } from "../src/server/db/client";

if (existsSync(".env")) process.loadEnvFile(".env");

const connection = await getConnection();
await connection.migrate();
await connection.close();
console.log("База обновлена");
