import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { logError } from "../errors";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const DATA_DIR = path.join(process.cwd(), ".data");
const LOCK_FILE = path.join(DATA_DIR, "pg.lock");
const MIGRATIONS = { migrationsFolder: path.join(process.cwd(), "drizzle") };

type Connection = { db: Db; migrate: () => Promise<void>; close: () => Promise<void> };

// Next.js перезагружает модули при правках, поэтому соединение живёт в globalThis.
const store = globalThis as unknown as { __crmConnection?: Promise<Connection> };

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const LOCK_REFRESH = 5_000;
const LOCK_STALE = 30_000;

/**
 * Локальную базу может открыть только один процесс, иначе файлы повредятся.
 * Одного номера процесса мало: после аварийной остановки Windows отдаёт его другой программе.
 * Поэтому владелец обновляет время метки, а давно не обновлявшаяся не считается.
 */
function lockLocalDatabase() {
  mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(LOCK_FILE)) {
    const pid = Number(readFileSync(LOCK_FILE, "utf8"));
    const isFresh = Date.now() - statSync(LOCK_FILE).mtimeMs < LOCK_STALE;
    if (pid && pid !== process.pid && isFresh && isRunning(pid)) {
      throw new Error(`Локальная база уже открыта процессом ${pid}. Остановите сервер (npm run dev) и повторите.`);
    }
  }
  writeFileSync(LOCK_FILE, String(process.pid));
  return setInterval(() => {
    // Метку могли удалить вместе с папкой: это не повод останавливать сервер.
    if (existsSync(LOCK_FILE)) utimesSync(LOCK_FILE, new Date(), new Date());
  }, LOCK_REFRESH).unref();
}

async function connect(): Promise<Connection> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    const [{ Pool }, { attachDatabasePool }, { drizzle }, { migrate }] = await Promise.all([
      import("pg"),
      import("@vercel/functions"),
      import("drizzle-orm/node-postgres"),
      import("drizzle-orm/node-postgres/migrator"),
    ]);
    const pool = new Pool({ connectionString: url });
    // На Vercel закрывает простаивающие соединения до остановки функции. В других местах ничего не делает.
    attachDatabasePool(pool);
    // Без обработчика обрыв простаивающего соединения остановил бы весь сервер.
    pool.on("error", (error) => logError("db", error));
    const db = drizzle(pool, { schema });
    return { db, migrate: () => migrate(db, MIGRATIONS), close: () => pool.end() };
  }

  if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOCAL_DB !== "1") {
    throw new Error("В рабочем режиме нужен DATABASE_URL с адресом PostgreSQL");
  }
  const refresh = lockLocalDatabase();
  const connection = await openPglite({ dataDir: path.join(DATA_DIR, "pg") });
  return {
    ...connection,
    close: async () => {
      await connection.close();
      clearInterval(refresh);
      rmSync(LOCK_FILE, { force: true });
    },
  };
}

/** Без пути создаёт базу в памяти — так работают тесты. `loadDataDir` — копия, сделанная через `dump`. */
export async function openPglite(options: { dataDir?: string; loadDataDir?: Blob } = {}) {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  const client = new PGlite(options);
  await client.waitReady;
  const db = drizzle(client, { schema });
  return {
    db: db as Db,
    migrate: () => migrate(db, MIGRATIONS),
    close: () => client.close(),
    dump: () => client.dumpDataDir("none"),
  };
}

export function getConnection() {
  store.__crmConnection ??= connect().catch((error) => {
    store.__crmConnection = undefined;
    throw error;
  });
  return store.__crmConnection;
}

export const getDb = async () => (await getConnection()).db;

/** Для тестов обработчиков API: подставляет готовое соединение. */
export function setConnection(connection: Connection) {
  store.__crmConnection = Promise.resolve(connection);
}
