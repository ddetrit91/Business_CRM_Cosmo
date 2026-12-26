import { or, sql, type AnyColumn } from "drizzle-orm";

export const PAGE_SIZE = 30;

/** Поиск подстроки без учёта регистра. Знаки % и _ ищутся как обычные символы. */
export const contains = (columns: AnyColumn[], query: string) => {
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  return or(...columns.map((column) => sql`${column} ilike ${pattern}`));
};

/** Порядок по алфавиту: без замены Ё, Ў, Қ, Ғ, Ҳ оказались бы после Я. */
export const alphabetical = (column: AnyColumn) => sql`translate(lower(${column}), 'ёўқғҳ', 'еукгх')`;

export const pageCount = (total: number, size = PAGE_SIZE) => Math.max(1, Math.ceil(total / size));
