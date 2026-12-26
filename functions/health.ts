import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

/** Отвечает, доступна ли база. Адрес открытый, поэтому данных CRM и текста ошибок здесь нет. */
export default async function health(): Promise<Response> {
  try {
    await pool.query("select 1");
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
