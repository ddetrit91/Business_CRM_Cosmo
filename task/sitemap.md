# Карта проекта

Здесь только то, что уже работает. Полный план страниц и API — в [SPEC.md](../SPEC.md), разделы 16 и 18.

## Страницы

| Адрес | Файл | Доступ | Назначение |
|---|---|---|---|
| `/login` | `src/app/(auth)/login/page.tsx` | Публичный | Вход по логину и паролю |
| `/change-password` | `src/app/(auth)/change-password/page.tsx` | С временным паролем | Обязательная смена пароля |
| `/pay/success`, `/pay/cancel` | `src/app/(auth)/pay/` | Публичный | Страницы для клиента после Stripe. `?lang=ru`, `uz`. После подтверждённой оплаты `success` открывает чек |
| `/receipt/[token]` | `src/app/(auth)/receipt/[token]/page.tsx` | По подписи в адресе | Чек об оплате: печать, PDF, копирование ссылки |
| `/` | `src/app/(crm)/page.tsx` | Все сотрудники | Показатели за период (`?period=`, `from`, `to`). Курьера ведёт в `/courier` |
| `/orders` | `src/app/(crm)/orders/page.tsx` | Админ, менеджер (свои) | Заказы: поиск, фильтр по этапу, оплате, датам (`from`, `to`, `by=created`) и сотруднику (`owner`) |
| `/orders/new` | `src/app/(crm)/orders/new/page.tsx` | Админ, менеджер | Новый заказ. `?client=` — сразу для клиента |
| `/orders/[id]` | `src/app/(crm)/orders/[id]/page.tsx` | Админ, менеджер (свои) | Заказ: этап, состав, расчёт, оплаты, история, действия |
| `/orders/[id]/edit` | `src/app/(crm)/orders/[id]/edit/page.tsx` | Админ, менеджер (свои) | Изменить заказ до отправки |
| `/deliveries` | `src/app/(crm)/deliveries/page.tsx` | Админ, менеджер (свои) | Доставки дня списком и на карте, назначение курьера |
| `/courier` | `src/app/(crm)/courier/page.tsx` | Курьер | Мои доставки на сегодня, наличные на руках |
| `/courier/[id]` | `src/app/(crm)/courier/[id]/page.tsx` | Курьер (назначенные ему) | Доставка: позвонить, маршрут, передал, не удалось. Работает и без связи |
| `/returns` | `src/app/(crm)/returns/page.tsx` | Админ, менеджер (свои) | Возвраты товара по состояниям |
| `/returns/[id]` | `src/app/(crm)/returns/[id]/page.tsx` | Админ, менеджер (свои) | Заявка: состав, решение, приём товара, расчёт |
| `/analytics` | `src/app/(crm)/analytics/page.tsx` | Админ, менеджер (свои) | Отчёты: `?tab=products`, `employees`, `clients`, `stock` |
| `/assistant` | `src/app/(crm)/assistant/page.tsx` | Админ, менеджер (свои данные) | Вопросы AI-ассистенту. `?c=` — разговор. Из остальных разделов он открывается окном по значку внизу справа (`src/components/assistant/widget.tsx`) |
| `/summary` | `src/app/(crm)/summary/page.tsx` | Админ | Утренняя сводка: выручка за вчера, долги, опоздания, что заканчивается |
| `/notifications` | `src/app/(crm)/notifications/page.tsx` | Все сотрудники | Свои уведомления |
| `/finance` | `src/app/(crm)/finance/page.tsx` | Админ | Итоги и все операции |
| `/finance/debts` | `src/app/(crm)/finance/debts/page.tsx` | Админ | Долги, просрочка, деньги к возврату |
| `/finance/cash` | `src/app/(crm)/finance/cash/page.tsx` | Админ | Наличные у курьеров и сдача в кассу |
| `/clients` | `src/app/(crm)/clients/page.tsx` | Админ, менеджер (свои) | Список, поиск, «Пора связаться», добавление |
| `/clients/[id]` | `src/app/(crm)/clients/[id]/page.tsx` | Админ, менеджер (свои) | Карточка: заказы, долг, бонусы, адреса, передача, архив |
| `/inventory` | `src/app/(crm)/inventory/page.tsx` | Админ, менеджер (чтение) | Каталог с остатками, категории, новый товар |
| `/inventory/[id]` | `src/app/(crm)/inventory/[id]/page.tsx` | Админ, менеджер (чтение) | Товар: доступно, в резерве, в пути, продано, партии, фото, движения, цены |
| `/inventory/expiry` | `src/app/(crm)/inventory/expiry/page.tsx` | Админ, менеджер (чтение) | Партии, у которых истёк или истекает срок |
| `/inventory/receipts` | `src/app/(crm)/inventory/receipts/page.tsx` | Админ | Поступления |
| `/inventory/receipts/new` | `src/app/(crm)/inventory/receipts/new/page.tsx` | Админ | Новое поступление |
| `/inventory/write-offs` | `src/app/(crm)/inventory/write-offs/page.tsx` | Админ | Списания и корректировки |
| `/settings` | `src/app/(crm)/settings/page.tsx` | Админ | Правила расчётов, сроки, предел вопросов ассистенту, подключения (Stripe, Gemini, Google Календарь) |
| `/employees` | `src/app/(crm)/employees/page.tsx` | Админ | Список, добавление и изменение сотрудников |
| `/audit` | `src/app/(crm)/audit/page.tsx` | Админ | Журнал важных действий |
| `/profile` | `src/app/(crm)/profile/page.tsx` | Все сотрудники | Язык, тема, вид интерфейса и меню, свой пароль |

## API

Файлы лежат в `src/app/api/v1/`.

| Метод | Адрес | Файл | Доступ | Назначение |
|---|---|---|---|---|
| POST | `/api/v1/auth/login` | `auth/login/route.ts` | Публичный | Вход: `login`, `password` → `mustChangePassword` и cookie |
| POST | `/api/v1/auth/logout` | `auth/logout/route.ts` | Публичный | Завершить текущую сессию |
| GET | `/api/v1/me` | `me/route.ts` | Вошедший | Данные текущего сотрудника |
| POST | `/api/v1/me/password` | `me/password/route.ts` | Вошедший | Сменить свой пароль |
| PATCH | `/api/v1/preferences` | `preferences/route.ts` | Публичный | Язык, тема и вид интерфейса (`design`) и меню (`menu`). Язык и тема вошедшего сохраняются в профиле, вид и меню — только в браузере |
| GET | `/api/v1/search?q=` | `search/route.ts` | Админ, менеджер (свои) | Общий поиск: заказы, клиенты, товары |
| GET | `/api/v1/employees` | `employees/route.ts` | Админ | Список сотрудников |
| POST | `/api/v1/employees` | `employees/route.ts` | Админ | Добавить сотрудника |
| PATCH | `/api/v1/employees/:id` | `employees/[id]/route.ts` | Админ | Изменить данные, пароль, доступ, статус. `transferClientsTo` — кому отдать клиентов |
| GET, POST | `/api/v1/products` | `products/route.ts` | Чтение — админ, менеджер. Запись — админ | Каталог: `q`, `category`, `state`, `page` |
| GET, PATCH | `/api/v1/products/:id` | `products/[id]/route.ts` | Так же | Товар с фото и историей цены |
| GET | `/api/v1/products/:id/movements` | `products/[id]/movements/route.ts` | Админ, менеджер | Движения товара |
| POST | `/api/v1/products/:id/images` | `products/[id]/images/route.ts` | Админ | Загрузить фото, тело запроса — файл |
| GET, PATCH, DELETE | `/api/v1/product-images/:id` | `product-images/[id]/route.ts` | Чтение — админ, менеджер. Запись — админ | Фото, сделать главным, удалить |
| GET, POST | `/api/v1/categories` | `categories/route.ts` | Чтение — админ, менеджер. Запись — админ | Категории |
| PATCH | `/api/v1/categories/:id` | `categories/[id]/route.ts` | Админ | Переименовать категорию |
| GET, POST | `/api/v1/stock/receipts` | `stock/receipts/route.ts` | Админ | Поступления. `POST` требует `Idempotency-Key` |
| POST | `/api/v1/stock/write-offs` | `stock/write-offs/route.ts` | Админ | Списать из партии. Требует `Idempotency-Key` |
| POST | `/api/v1/stock/adjustments` | `stock/adjustments/route.ts` | Админ | Исправить остаток партии. Требует `Idempotency-Key` |
| GET | `/api/v1/stock/lots` | `stock/lots/route.ts` | Админ, менеджер | Партии: `product`, `state`, `empty=1` — вместе с опустевшими |
| GET, POST | `/api/v1/clients` | `clients/route.ts` | Админ, менеджер (свои) | Клиенты: `q`, `owner`, `state`, `page` |
| GET, PATCH | `/api/v1/clients/:id` | `clients/[id]/route.ts` | Админ, менеджер (свои) | Карточка. Лимит долга меняет только админ |
| POST | `/api/v1/clients/:id/transfer` | `clients/[id]/transfer/route.ts` | Админ | Передать другому сотруднику |
| GET | `/api/v1/clients/:id/orders` | `clients/[id]/orders/route.ts` | Админ, менеджер (свои) | Заказы клиента |
| GET | `/api/v1/clients/:id/transactions` | `clients/[id]/transactions/route.ts` | Админ, менеджер (свои) | Операции клиента |
| GET | `/api/v1/clients/:id/bonuses` | `clients/[id]/bonuses/route.ts` | Админ, менеджер (свои) | Баллы и их история |
| POST | `/api/v1/clients/:id/bonuses/adjust` | `clients/[id]/bonuses/adjust/route.ts` | Админ | Изменить баллы вручную. Требует `Idempotency-Key` |
| GET, POST | `/api/v1/orders` | `orders/route.ts` | Админ, менеджер (свои) | Заказы: `q`, `state`, `owner`, `page`. `POST` требует `Idempotency-Key` |
| GET, PATCH, DELETE | `/api/v1/orders/:id` | `orders/[id]/route.ts` | Админ, менеджер (свои) | Заказ. Удалить можно только черновик |
| POST | `/api/v1/orders/:id/confirm`, `/pack`, `/ship`, `/cancel` | `orders/[id]/<действие>/route.ts` | Админ, менеджер (свои) | Следующий этап или отмена. Требуют `Idempotency-Key` и `version` |
| POST | `/api/v1/orders/:id/payments` | `orders/[id]/payments/route.ts` | Админ, менеджер (свои) | Принять оплату |
| POST | `/api/v1/orders/:id/payment-links` | `orders/[id]/payment-links/route.ts` | Админ, менеджер (свои) | Ссылка на онлайн-оплату |
| POST | `/api/v1/payment-links/:id/close`, `/refresh` | `payment-links/[id]/<действие>/route.ts` | Админ, менеджер (свои) | Закрыть ссылку, проверить оплату в Stripe |
| POST | `/api/v1/webhooks/stripe` | `webhooks/stripe/route.ts` | По подписи Stripe | События об оплатах и возвратах |
| POST | `/api/v1/orders/:id/refunds` | `orders/[id]/refunds/route.ts` | Админ | Вернуть переплату. `method=online` — через Stripe |
| GET, POST | `/api/v1/deliveries` | `deliveries/route.ts` | Чтение — свои у каждой роли. Запись — админ, менеджер | Доставки дня, назначить курьера |
| GET, PATCH, DELETE | `/api/v1/deliveries/:id` | `deliveries/[id]/route.ts` | Так же | Доставка, изменить, снять назначение |
| POST | `/api/v1/deliveries/:id/fail` | `deliveries/[id]/fail/route.ts` | Админ, назначенный курьер | Не удалось: причина |
| POST | `/api/v1/deliveries/:id/accept-return` | `deliveries/[id]/accept-return/route.ts` | Админ, менеджер (свои) | Принять товар обратно: `next=retry` (снова в резерв) или `next=cancel` с `reason` (отменить заказ) |
| POST | `/api/v1/deliveries/:id/photos` | `deliveries/[id]/photos/route.ts` | Админ, назначенный курьер | Фото передачи, тело запроса — файл |
| GET | `/api/v1/delivery-photos/:id` | `delivery-photos/[id]/route.ts` | Кому доступна доставка | Фото |
| GET, POST | `/api/v1/returns` | `returns/route.ts` | Админ, менеджер (свои) | Возвраты, новая заявка |
| GET | `/api/v1/returns/:id` | `returns/[id]/route.ts` | Админ, менеджер (свои) | Заявка |
| POST | `/api/v1/returns/:id/approve`, `/reject`, `/complete` | `returns/[id]/<действие>/route.ts` | Админ | Решение и приём товара |
| POST | `/api/v1/deliveries/:id/complete` | `deliveries/[id]/complete/route.ts` | Админ, назначенный курьер | Доставлено: кому и сколько получено |
| GET | `/api/v1/finance/summary`, `/transactions`, `/debts` | `finance/<раздел>/route.ts` | Админ | Итоги, операции, долги |
| POST | `/api/v1/finance/transactions/:id/reverse` | `finance/transactions/[id]/reverse/route.ts` | Админ | Обратная запись вместо ошибочной |
| GET, POST | `/api/v1/cash-handovers` | `cash-handovers/route.ts` | Админ | Наличные курьеров, приём в кассу |
| GET | `/api/v1/analytics/summary`, `/products`, `/employees`, `/clients`, `/stock` | `analytics/<раздел>/route.ts` | Админ, менеджер (свои) | Показатели: `period`, `from`, `to` |
| GET | `/api/v1/reports/:name` | `reports/[name]/route.ts` | Админ, менеджер (свои: `summary`, `products`, `clients`, `stock`) | Отчёт файлом Excel. `employees`, `transactions`, `debts` — только админ. Параметры как у страницы |
| GET | `/api/v1/summary` | `summary/route.ts` | Админ | Утренняя сводка |
| GET | `/api/v1/notifications` | `notifications/route.ts` | Вошедший | Свои уведомления. Раз в час запускает проверки по времени, после 8:00 — утреннюю сводку |
| POST | `/api/v1/notifications/read` | `notifications/read/route.ts` | Вошедший | Отметить прочитанными |
| POST | `/api/v1/assistant/messages` | `assistant/messages/route.ts` | Админ, менеджер | Вопрос (`question`, `conversationId`) или повтор (`messageId`) → ответ и источники |
| GET | `/api/v1/assistant/conversations`, `/:id` | `assistant/conversations/` | Автор | Свои разговоры |
| POST | `/api/v1/calendar/connect` | `calendar/connect/route.ts` | Админ | Начать вход в Google → `url` |
| GET | `/api/v1/calendar/callback` | `calendar/callback/route.ts` | Админ | Сюда возвращает Google |
| POST | `/api/v1/calendar/disconnect` | `calendar/disconnect/route.ts` | Админ | Отключить и отозвать доступ |
| POST | `/api/v1/calendar/events` | `calendar/events/route.ts` | Админ, менеджер (свои) | Добавить или перенести событие |
| GET, PATCH | `/api/v1/settings` | `settings/route.ts` | Админ | Настройки |
| GET | `/api/v1/audit?page=` | `audit/route.ts` | Админ | Журнал, по 50 записей |
