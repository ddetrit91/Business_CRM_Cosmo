# Технологии

| Часть | Что используется |
|---|---|
| Язык, среда | TypeScript 5.9, Node.js 20.15+ |
| Приложение | Next.js 16.5 (App Router), React 19 |
| База | PostgreSQL через Drizzle ORM 0.45. Локально — PGlite, на сервере — `pg` и `DATABASE_URL` . Облачная база — Neon (`neon.ts`, `neon deploy`), перенос данных — `npm run db:copy` |
| Пароли | `@node-rs/argon2` (Argon2id) |
| Проверка данных | Zod 4 |
| Переводы | next-intl 4, языки `ru` и `uz-Cyrl` |
| Стили | CSS Modules и переменные в `src/app/globals.css`, без UI-библиотек |
| Шрифты | Geologica (заголовки), Golos Text (текст), оба с узбекскими буквами. Файлы в `src/app/fonts`, лицензия OFL |
| Иконки | lucide-react |
| Рисунки | свои SVG в `scene.tsx` и `shelf.tsx` |
| Анимация | `motion` 15 (жидкость на полке), `@number-flow/react` 0.6 (смена выручки) |
| Карта | Leaflet; Яндекс Tiles API (`YANDEX_TILES_API_KEY`), запасные плитки OpenStreetMap (`MAP_TILES_URL`) |
| Онлайн-оплата | `stripe` 23, только ключи `sk_test_` |
| AI | Google Gemini API, свой клиент через `fetch`, модель `gemini-3.8-flash` (`AI_MODEL`) |
| Календарь | MCP-сервер Google Calendar, свой клиент через `fetch` |
| Фото | `sharp` 0.35. С `AWS_ENDPOINT_URL_S3` — закрытое хранилище Neon `uploads`, иначе файлы в `.data/uploads` |
| Тесты | Vitest 4 с базой PGlite в памяти |

Vitest 5 требует Node 22, поэтому пока версия 4.
