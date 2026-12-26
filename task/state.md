# Состояние проекта

Обновлено: 26.12.2026. Код на GitHub, ветка `main`, сайт на Vercel обновляется сам.

**Сейчас:** готовы все восемь этапов из SPEC, выгрузка в Excel, утренняя сводка и состояния товара (резерв, в пути, продан). Ассистент работает на Google Gemini с ключом владельца. Добавлен вид интерфейса с рисунками, прежний включается в профиле. Stripe проверен настоящей тестовой оплатой. Google Calendar подключён через сервис-аккаунт к общему календарю «Доставки»: чтение и вопрос Google проверены на настоящем сервере, запись после согласия человека ещё нет. Что осталось до запуска — в [todo.md](todo.md).

**Запуск:** `npm run setup` один раз, затем `npm run dev` → http://localhost:3000. Логины `admin`, `kamola` (менеджер), `timur` (курьер), пароли в `.env`.

**Как устроено**
- `src/server/` — бизнес-логика. Функции получают `db` и `actor` и сами проверяют права.
- `src/server/http.ts` — общая обёртка API: сессия, защита от чужих сайтов, проверка данных, ошибки на языке пользователя.
- `src/server/page.ts` — `requireActor` и `requireAdmin` для страниц. Вызывать в каждой странице, а не только в layout.
- `src/server/stock/levels.ts` — `moveOnHand` единственная меняет количество на складе и в пути: партия, итог и история вместе. Рядом `changeReserve` (резерв), `shipReserved` (выдача курьеру), `sellShipped` (доставлен → продан), `takeBackShipped` (неудачная доставка).
- `src/server/orders/` — `service.ts` (действия), `queries.ts` (чтение), `calc.ts` (расчёт суммы, общий с формой), `access.ts`.
- `src/server/finance/ledger.ts` — остаток, долг, свободный лимит (`assertCreditLimit`) и наличные курьера считаются по операциям. `src/server/bonuses/service.ts` — баллы, `bonuses/calc.ts` — корректировка при возврате, общая с формой.
- Порядок блокировок везде: сотрудник → клиент → заказ → остатки по id товара.
- `src/server/deliveries/`, `returns/`, `analytics/`, `notifications/` — по модулю на раздел. `notifications/checks.ts` — проверки раз в час.
- `src/server/reports/` — выгрузка: `service.ts` (какие отчёты), `xlsx.ts` (сборка файла). `src/server/summary/` — утренняя сводка.
- `src/server/payments/` — `provider.ts` (общий интерфейс), `stripe.ts`, `service.ts`.
- `src/server/assistant/` — `tools.ts` (функции чтения), `agents.ts` (цикл), `service.ts` (разговоры и пределы).
- `src/server/calendar/` — `google.ts` (вход и MCP), `service-account.ts` (ключ компании), `service.ts`. Шифрование — `src/server/secrets.ts`.
- `src/app/(crm)/courier/` — экран курьера с очередью в телефоне.
- Тесты внешних сервисов подменяют сеть: `tests/online-helpers.ts`, `replaceAiFetch`, `replaceGoogleFetch`.
- `src/server/idempotency.ts` — `once` не даёт провести действие дважды.
- `src/app/(auth)`, `src/app/(crm)` — страницы. `src/components/` — общие части: `drawer` и `use-form` для форм, `table.module.css`, `list-filters`, `pager`, `toast`, `flask` (уровень остатка).
- `src/components/scene.tsx` — рисунки разделов и пустых списков, `shelf.tsx` — полка на главной. Вид задаёт `data-design` на `<html>` (`new` или `classic`, cookie `crm_design`): новые стили пишутся под `:global(:root[data-design="new"])`, общие правила не меняются.
- `src/components/assistant/` — `talk.tsx` (разговор, общий для раздела и окна), `widget.tsx` (значок и окно поверх CRM, подключены в `(crm)/layout.tsx`).
- `src/components/guide/` — подсказки для новичка: `pages.ts` (адрес → шаги), `guide.tsx` (кнопка и карточка). Тексты в `guide.pages`, места на страницах отмечены `data-guide`.
- `src/app/(crm)/product-mix.tsx` — «пирог» и лидеры на главной, расчёт `productMix` в `src/server/analytics/service.ts`.
- Меню: `src/components/nav.tsx`, `user-card.tsx`, `shell.module.css`. Вид задаёт `data-menu` на `<html>` (`classic` по умолчанию или `floating`, cookie `crm_menu`).
- `src/app/fonts.ts` — шрифты из `src/app/fonts/`, порядок наборов задан в `globals.css`.
- `src/i18n/messages/` — тексты. Узбекский файл проверяется типами и тестом.
- `drizzle/` — миграции. После правки `schema.ts`: `npm run db:generate -- --name <имя>`, затем `npm run db:migrate`.

**Важно:** локальную базу открывает только один процесс. Перед `db:migrate` и `db:seed` остановите `npm run dev`.
