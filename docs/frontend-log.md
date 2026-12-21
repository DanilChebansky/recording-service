# Журнал подключения клиентских экранов

Журнал отражает текущую реализацию в `web`. Ошибки API показываются текстом из поля `error`, кроме ошибки авторизации, которая выводится как «Требуется вход».

| Экран в прототипе | Файл проекта | Что показывает | Эндпоинты | Поля ответа на экране |
|---|---|---|---|---|
| `landing-nogotochki.html` | `web/landing-nogotochki.html` | Главная, услуги и мастера | `GET /api/services`, `GET /api/masters`, `GET /api/me` | Услуги: `name`, `description`, `durationMinutes`, `priceMinor`; мастера: `firstName`, `lastName`, `specialization`, `photoUrl`. `/me` проверяет авторизацию для ссылки в кабинет. |
| `login.html` | `web/login.html` | Форма входа | `POST /api/auth/login` | Сообщения об ошибках и поля ошибок. Токен используется для авторизации и не выводится. |
| `registration.html` | `web/registration.html` | Форма регистрации | `POST /api/auth/register` | Сообщения об ошибках и поля ошибок. Токен используется для авторизации и не выводится. |
| `password-recovery.html` | `web/password-recovery.html` | Информация о восстановлении пароля | Нет | Нет. API восстановления отсутствует. |
| `services.html` | `web/services.html` | Каталог услуг и итог выбранных услуг | `GET /api/services` | `name`, `description`, `category`, `durationMinutes`, `priceMinor`. Итог цены и длительности складывается на клиенте. |
| `master-selection.html` | `web/master-selection.html` | Выбранные услуги и список подходящих и неподходящих мастеров | `GET /api/services`, `GET /api/masters`, `GET /api/masters?serviceId=…` | Услуги: `name`, `durationMinutes`; мастера: `firstName`, `lastName`, `specialization`, `photoUrl`. Подходящие мастера определяются по `id` в отфильтрованном ответе. |
| `date-time.html` | `web/date-time.html` | Календарь, свободные начала и окончание визита | `GET /api/services`, `GET /api/masters?serviceId=…`, `GET /api/availability` | Названия услуг, имя мастера, длительность услуг, `available[].startsAt`, `available[].endsAt`, `timezone`. Сетка начальных интервалов строится экраном для 09:00–18:00 с шагом 15 минут. |
| `booking-reschedule.html` | `web/date-time.html?bookingId=…` | Режим переноса, старое время и выбор нового | `GET /api/bookings/{id}`, `GET /api/availability` с `excludeBookingId`, `POST /api/bookings/{id}/reschedule` | Из записи показываются `starts_at`, `ends_at`, имена мастера и услуг; из доступности — `available[].startsAt`, `available[].endsAt`, `timezone`. |
| `booking-review.html` | `web/booking-review.html` | Данные клиента, сводка визита, таймер удержания и подтверждение | `GET /api/services`, `GET /api/masters?serviceId=…`, `GET /api/availability`, `GET /api/me`, `PATCH /api/me`, `POST /api/holds`, `DELETE /api/holds/{holdToken}`, `POST /api/bookings` | Услуги и мастер, `user.firstName`, `lastName`, `email`, `phone`, время из выбранного слота и `timezone`. Таймер рассчитывается по `expiresAt`; при конфликте показываются варианты из `availableSlots` или запроса доступности. |
| `booking-created.html` | `web/booking-created.html` | Подтверждение созданной записи и её детали | `GET /api/bookings/{id}`, при необходимости `GET /api/availability` | `booking.public_code` или `id`, `services[].name`, `durationMinutes`, `priceMinor`, `totalDurationMinutes`, `totalPriceMinor`, `master.firstName`, `master.lastName`, `starts_at`, `ends_at`, `timezone`. |
| `client-account.html` | `web/client-account.html` | Ближайшие записи, история и пустые состояния | `GET /api/bookings`, `GET /api/me`, `POST /api/auth/logout` | У записи — `services[].name`, имя мастера, `status`, `starts_at`, `ends_at`, `totalPriceMinor`. В общей шапке — `user.firstName`, `lastName`, `email`. |
| `booking-details.html` | `web/booking-details.html` | Детали записи, переходы к отмене и переносу | `GET /api/bookings/{id}`, `GET /api/me`, `POST /api/auth/logout` | `public_code` или `id`, `status`, услуги с длительностью и ценой, `totalDurationMinutes`, `totalPriceMinor`, имя мастера, `starts_at`, `ends_at`, `client_note`; данные клиента в шапке, как в кабинете. |
| `booking-cancel.html` | `web/booking-cancel.html` | Детали перед отменой и результат | `GET /api/bookings/{id}`, `POST /api/bookings/{id}/cancel` | `public_code` или `id`, `status`, услуги с длительностью и ценой, `totalDurationMinutes`, `totalPriceMinor`, имя мастера, `starts_at`, `ends_at`. |

Отдельные страницы профиля и уведомлений пока не собраны. Поля профиля доступны на экране подтверждения записи.

## Исправления по ходу вёрстки

- После выхода данные записи оставались видны, а ошибка содержала техническое сообщение про bearer-токен. Добавлено скрытие данных при выходе и понятное сообщение «Требуется вход».
- Подтверждение отмены открывалось в окне на других экранах. Оно перенесено на отдельную страницу `booking-cancel.html`.
- На странице выбора времени кнопка «Продолжить» была слишком низкой. Её высота приведена к высоте кнопок подтверждения.
- После добавления мобильного меню ссылки пропали на компьютере. Для широкого экрана меню открывается автоматически.
- Текст в ячейках календаря не помещался. Для подписей включён перенос.
- Кнопка возврата после отмены была слишком низкой. Её высота приведена к кнопкам подтверждения.
- При наличии активных записей в кабинете не было перехода к выбору услуги. Добавлена кнопка над списком.


## Каркас администратора

Общая форма `web/login.html` после входа запрашивает `GET /api/me`: роль `admin` направляет на `/admin`, роль `client` — в кабинет или к продолжению записи. При наличии обеих ролей приоритет у администратора.

`/admin`, `/admin/services` и `/admin/masters` отображают пустые разделы записей, услуг и мастеров; данные этих разделов пока не запрашиваются. `GET /api/me` проверяет состояние входа в интерфейсе, `POST /api/auth/logout` выполняет выход. Сервер проверяет роль для каждой административной страницы и каждого `/api/admin/*` независимо от интерфейса. Для навигации по страницам используется HttpOnly cookie с той же серверной сессией; API по-прежнему принимает bearer-токен.
