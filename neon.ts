import { defineConfig } from "@neon/config/v1";

/** Что есть в проекте Neon: база, закрытое хранилище фото и проверка доступности. Применяет `neon deploy`. */
export default defineConfig({
  functions: {
    health: { name: "Проверка базы", source: "./functions/health.ts" },
  },
  buckets: {
    uploads: { access: "private" },
  },
  // Пробные ветки удаляются сами через неделю.
  branch: (branch) => (branch.exists || branch.isDefault ? {} : { ttl: "7d" }),
});
