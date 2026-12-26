// Переносит локальную базу и фото в Neon. Работает только с пустой облачной базой и сверяет каждую таблицу.
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { savePhoto } from "../src/server/photos";

if (existsSync(".env")) process.loadEnvFile(".env");

/** Сеансы входа и счётчики неудачных попыток относятся к этому компьютеру. */
const SKIPPED = ["sessions", "login_throttle"];
const url = process.env.DATABASE_URL_UNPOOLED?.trim();
if (!url) throw new Error("В .env не заполнен DATABASE_URL_UNPOOLED");
if (existsSync(".data/pg.lock")) throw new Error("Остановите сервер (npm run dev) и повторите");

const digest = (table: string) => `select count(*)::int as rows, md5(coalesce(string_agg(md5(t::text), '' order by md5(t::text)), '')) as hash from "${table}" t`;

const local = await PGlite.create(".data/pg");
const pool = new Pool({ connectionString: url, max: 1 });
const cloud = await pool.connect();
try {
  await local.exec("set timezone = 'UTC'");
  await cloud.query("set timezone = 'UTC'");
  const { rows: tables } = await local.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public'");
  const { rows: links } = await local.query<{ child: string; parent: string }>(
    "select distinct c.relname as child, p.relname as parent from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid where k.contype = 'f' and c.oid <> p.oid",
  );
  // Сначала таблицы, на которые ссылаются остальные.
  const ordered: string[] = [];
  let left = tables.map((table) => table.name).sort();
  while (left.length > 0) {
    const ready = left.filter((name) => links.every((link) => link.child !== name || !left.includes(link.parent)));
    if (ready.length === 0) throw new Error(`Таблицы ссылаются друг на друга по кругу: ${left.join(", ")}`);
    ordered.push(...ready);
    left = left.filter((name) => !ready.includes(name));
  }

  await cloud.query("begin");
  for (const name of ordered) {
    const { rows } = await cloud.query(`select 1 from "${name}" limit 1`);
    if (rows.length > 0) throw new Error(`В облачной базе уже есть данные: ${name}`);
  }
  for (const name of ordered.filter((table) => !SKIPPED.includes(table))) {
    const { rows } = await local.query<{ data: string }>(`select coalesce(json_agg(t), '[]')::text as data from "${name}" t`);
    await cloud.query(`insert into "${name}" overriding system value select * from json_populate_recordset(null::"${name}", $1::json)`, [rows[0]!.data]);
    const [before, after] = [(await local.query(digest(name))).rows[0], (await cloud.query(digest(name))).rows[0]] as { rows: number; hash: string }[];
    if (before!.hash !== after!.hash) throw new Error(`Таблица ${name} перенеслась с отличиями`);
    console.log(`${name}: ${after!.rows}`);
  }
  // Номера заказов и записей продолжаются с последнего.
  const { rows: counters } = await cloud.query("select table_name, column_name from information_schema.columns where table_schema = 'public' and is_identity = 'YES'");
  for (const { table_name: table, column_name: column } of counters) {
    await cloud.query(`select setval(pg_get_serial_sequence('"${table}"', '${column}'), greatest(max("${column}"), 1), max("${column}") is not null) from "${table}"`);
  }
  await cloud.query("commit");

  const folder = path.join(".data", "uploads");
  const photos = existsSync(folder) ? (await readdir(folder)).filter((file) => file.endsWith(".webp")) : [];
  for (const file of photos) await savePhoto(path.basename(file, ".webp"), await readFile(path.join(folder, file)));
  console.log(`Все таблицы совпадают. Фото: ${photos.length}`);
} catch (error) {
  await cloud.query("rollback");
  throw error;
} finally {
  cloud.release();
  await pool.end();
  await local.close();
}
