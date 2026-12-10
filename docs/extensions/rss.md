# Расширение `rss`: лента блога для читалок, ботов и рассылок

> **Что:** документация расширения `rss` для разработчика и его ИИ-агента: что оно делает, как устроено, где код, как сделать свою версию, проверить её и предложить правку.
> **Дата:** 2026-11-30. Статус: beta, код на ревью, в продакшене ещё не включено.
> **Главное:** ленты RSS 2.0, Atom 1.0 и JSON Feed 1.1 по адресам `https://<канал>.seomeow.com/rss`, `/atom`, `/feed.json` отдаёт отдельный сервис `rss-server` (Rust, приватный репозиторий `seo-meow/rss`). Лента есть только у канала, где автор включил расширение; выключено - все адреса отвечают 404, ссылок в блоге нет, настройки сохраняются. В открытом репозитории - манифест, страница каталога, MCP и SDK; своя версия ленты строится на публичном API блога.

## Что делает

**Автору канала.** Включает «RSS» в кабинете (`/dashboard/extensions`), выбирает число постов в ленте и полный текст или только начало, копирует адрес `https://<канал>.seomeow.com/rss`. Адрес вставляется в Feedly или Inoreader («Добавить ленту», «Follow»), в любой Telegram-бот для RSS, в RSS-кампанию Mailchimp, в Zapier или Make. Без полного текста читатель видит начало поста и ссылку «Читать в блоге» и приходит в блог.

**Читателю.** Новые посты блога в привычной читалке или рассылке. Если открыть адрес ленты в браузере, вместо XML показывается страница в стиле блога: что это за адрес, куда его вставить и последние посты.

**Поисковикам и ИИ.** У включившего блога в `<head>` каждой страницы три `<link rel="alternate">` (RSS, Atom, JSON Feed), в подвале ссылка «RSS». Ссылки в лентах канонические: `<baseLink канала>/post/<slug>`.

## Статус: beta

Ничего из этого ещё не смёржено и не выкатано: PR на ревью, флаги выключены, сервис не развёрнут.

| Часть | Где | Что работает в коде и покрыто тестами | Флаг (по умолчанию) |
|---|---|---|---|
| Сервис лент `rss-server` | seo-meow/rss (приватный), PR #8 | три формата, включение по каналу, настройки `limit` и `full_content`, страница для браузера, кэш и поведение при сбое backend; ленты проверены валидатором W3C: valid, 0 ошибок | `APP_SERVICE__REQUIRE_EXTENSION=true` (лента только у включивших) |
| Включение по каналу, хранение настроек | backend (приватный), модуль `extension` | `PUT /api/v1/admin/extensions/rss`, публичный `GET /api/v1/extensions` с `settings.public` | `SEOMEOW_EXTENSIONS_ENABLED` выключен |
| Ссылки в блоге (`alternate`, «RSS» в подвале) | blogs (приватный) | только у канала с включённым `rss`, выключено - страница байт в байт как без расширений | `EXTENSIONS_RENDER` выключен |
| Карточка в кабинете | blogs (приватный) | адрес, «Скопировать адрес», шаги, сохранённые настройки, копия полей `x-public` в `settings.public` | тумблер: `NEXT_PUBLIC_EXTENSIONS_API`; пометка «Бета» до `RSS_LIVE = true` |
| Адрес ленты в боте (`/extensions`) | post-bot (приватный) | `RSS: https://<канал>.seomeow.com/rss`, пока `rss` включён | `EXTENSIONS_SYNC_ENABLED` выключен |
| Манифест, страница каталога, промпт ИИ-чата, MCP | seomeow-open (открытый) | настройки с `x-public`, «Как подключить», блок разработчика, `get_extension_setup` для `rss` | нет |

Пока `SEOMEOW_EXTENSIONS_ENABLED` выключен, сервис с настройками по умолчанию отвечает 404 на все ленты: так и задумано. Запустить ленты раньше расширений можно `APP_SERVICE__REQUIRE_EXTENSION=false` - тогда лента у всех каналов с настройками по умолчанию.

## Архитектура

```mermaid
flowchart LR
  owner["Автор: кабинет blogs, /dashboard/extensions"] -- "PUT /api/v1/admin/extensions/rss (enabled, settings + settings.public)" --> backend[("backend: extension_installation")]
  reader["Читалка, Telegram-бот, Mailchimp"] -- "GET /rss, /atom, /feed.json" --> edge["edge *.seomeow.com"]
  edge --> rss["rss-server (seo-meow/rss)"]
  rss -- "GET /api/v1/extensions, X-Host, кэш 60 с" --> backend
  rss -- "GET /api/v1/channel, /posts, /posts/slug" --> backend
  blogs["Блог (blogs): alternate и ссылка в подвале"] -- "GET /api/v1/extensions, кэш 60 с" --> backend
  bot["post-bot: /extensions"] -- "внутренний API" --> backend
```

Поток данных:

1. Автор включает «RSS» в кабинете. Кабинет пишет `enabled` и `settings`; поля манифеста с `x-public: true` (`limit`, `full_content`) он копирует ещё и в `settings.public`.
2. Публичный `GET /api/v1/extensions` для хоста блога отдаёт только включённые расширения и только их `public`: `{ "rss": { "enabled": true, "public": { "limit": 20, "full_content": true } } }`. Ключ не нужен.
3. Запрос ленты приходит на edge и идёт в `rss-server` с исходным `Host`. Сервис по хосту спрашивает `/api/v1/extensions` (кэш 60 с на хост, не больше 2000 хостов). Есть `rss` - читает канал и посты и собирает ленту с настройками автора. Нет `rss` или 404 - отвечает 404 `application/problem+json`, посты не читает.
4. Сбой backend: сервис берёт последний ответ по этому хосту, если ему меньше 10 минут; иначе 502 без кэша. Хост, который сервис ни разу не читал, ленту не получает: «включено» по умолчанию не бывает.
5. Блог по тому же публичному ответу рисует или не рисует `alternate` и ссылку «RSS».

**События.** Вебхуков у расширения нет (`events` в манифесте нет): сервис читает публичный API по запросу ленты. Свежесть ленты задаёт кэш: 60 с у сервиса, `s-maxage=300` и `stale-while-revalidate=60` на edge.

## Где живёт код

| Что | Репозиторий | Путь | Контрибьютор может менять |
|---|---|---|---|
| Манифест | seomeow-open (открытый) | `registry/extensions/rss/extension.yaml` | да, через PR с ревью |
| Страница в каталоге, «Как подключить», блок разработчика, промпт ИИ-чата | seomeow-open | `site/src/guides.ts`, `site/src/render.ts` | да |
| Шаги настройки через MCP (`get_extension_setup`, `draft_extension_settings`) | seomeow-open | `packages/mcp/src/setup.ts`, `packages/mcp/src/server.ts` | да |
| Клиент публичного API | seomeow-open | `packages/sdk/src/client.ts` | да |
| Тесты каталога и MCP по `rss` | seomeow-open | `site/test/site.test.ts`, `site/test/platform.test.ts`, `packages/mcp/test/server.test.ts` | да |
| Сервис лент: маршруты, форматы, кэш, страница для браузера | seo-meow/rss (приватный) | `services/rss-server/src/` (`service.rs`, `extensions.rs`, `builders/`, `html_view.rs`, `tests.rs`) | нет |
| Хранение установок, публичный API расширений | backend (приватный) | модуль `modules/extension` | нет |
| Ссылки в блоге, карточка кабинета | blogs (приватный) | `lib/extensions/render/rss.ts`, `components/cms/extensions/` | нет |
| `/extensions` в боте | post-bot (приватный) | | нет |

Сервис лент закрыт. Правки самой ленты (новый формат, другое поле в записи) предлагайте через форму «Обратная связь и идеи» на странице расширения или в PR к манифесту с описанием: команда сделает свою часть. Всё, что видит автор в каталоге и в ИИ-чате, - в открытом репозитории.

## Манифест

Файл: `registry/extensions/rss/extension.yaml`.

| Поле | Значение | Зачем |
|---|---|---|
| `id` | `rss` | имя папки и ключ в `/api/v1/extensions` |
| `kind` | `builtin` | встроенное расширение SeoMeow |
| `categories` | `content`, `seo` | разделы каталога |
| `sources` | `telegram` | откуда посты |
| `scopes` | `posts:read`, `channel:read` | только публичный API: `/api/v1/channel`, `/api/v1/posts`, `/api/v1/posts/<slug>`, `/api/v1/extensions` |
| `events` | нет | вебхуки не нужны |
| `settings` | `limit`, `full_content` | форма настроек в кабинете, см. ниже |
| `status` | `beta` | работает, есть известные ограничения |

### Настройки (`settings`)

| Поле | Тип | Значения | По умолчанию | `x-public` | Что меняет |
|---|---|---|---|---|---|
| `limit` | integer | 1-50 | 20 | да | сколько последних постов в ленте; `?limit=` в адресе может попросить другое число, до 50 |
| `full_content` | boolean | `true`, `false` | `true` | да | `false`: в записи начало поста до 300 знаков и ссылка «Читать в блоге», картинки поста не запрашиваются |

**Соглашение `x-public`.** Поле с `x-public: true` кабинет при сохранении копирует в `settings.public`. Публичный `GET /api/v1/extensions` отдаёт только `public`, поэтому сервис читает настройки без токена. Значения видит любой, кто знает адрес блога: помечайте так только то, что и так видно в ленте. Плохое значение в `public` сервис заменяет значением по умолчанию. В JSON Schema реестра это поле пока не описано (задача ниже).

## Включение, выключение, повторное включение

| Действие | Что происходит | Через сколько видно |
|---|---|---|
| Включить | `enabled=true`; ленты отвечают 200; в блоге появляются `alternate` и «RSS»; в боте - адрес ленты | до 60 с кэша сервиса и блога; 404 до этого кэшировался на 60 с |
| Выключить | `enabled=false`, настройки остаются; все адреса ленты 404; ссылок в блоге нет; в кабинете вместо адреса - как включить | около 6 минут: 60 с сервиса + `s-maxage` 300 с на edge + до 60 с `stale-while-revalidate` |
| Включить снова | та же строка с прежними `limit` и `full_content`; лента совпадает с прежней байт в байт | как при включении |
| «Удалить данные расширения» | отдельная кнопка с подтверждением, `DELETE /api/v1/admin/extensions/rss/data`: строка и настройки удаляются | сразу |

Посты, которые читалки уже забрали, остаются у них: их не удаляет ни один сервис.

## Как сделать свою версию

Сервис `rss-server` закрыт, поэтому своя версия - это свой сервис на публичном API блога. Например: лента по одному тегу (`/api/v1/posts/by-tag/<тег>`), дайджест за неделю, другой формат записи.

```bash
npx create-seomeow-extension my-rss --from rss --github ваш-логин
```

Что получится (проверено на этой ветке): папка `my-rss` с `extension.yaml`, где `forked_from: rss`, `kind: service`, настройки `limit` и `full_content` скопированы вместе с `x-public`, и сервис на Node (`src/server.js`) с проверкой подписи вебхуков и тестами. Из шаблона в манифест попадают право `webhooks`, событие `post.changed` и `endpoints.webhook_url`. Вебхуки от SeoMeow придут со второй волной; ленте они не нужны - удалите их из манифеста, если не планируете реагировать на новые посты.

Чтение постов через SDK:

```ts
import { SeoMeowClient } from "@seomeow/sdk"

const blog = new SeoMeowClient({ channel: "alexandr-palchikov.seomeow.com" })
const page = await blog.listPostsByTag("news", { size: 20 })   // slug тега из blog.listTags()
for (const post of page.posts) console.log(post.title, blog.postUrl(post.slug))
```

Что важно повторить из встроенной ленты: канонические ссылки на пост (`postUrl`), экранирование текста, предел числа постов, кэш ответов, ответ 404, когда автор выключил версию. Своя версия появится в кабинете автора, только когда команда добавит её id в список доступных на backend; до второй волны (ключи, установки, вебхуки) настройки своей версии живут в её конфигурации.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт.

## Как проверить локально

Открытая часть (Node 20.19 или новее):

```bash
npm install
npx vitest run site packages/mcp registry   # страница rss, промпт ИИ-чата, MCP get_extension_setup, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/  ->  карточка RSS
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Мок публичного ответа для своей версии: сервис должен отдавать ленту только при таком ответе `GET /api/v1/extensions` для хоста блога

```json
{ "rss": { "enabled": true, "public": { "limit": 7, "full_content": false } } }
```

и 404 при ответе без `rss` (`{}`) или при 404 самого `/api/v1/extensions`. Сейчас на проде этот адрес отвечает 404: расширения на backend не включены.

Сервис лент (только для команды, нужен доступ к `seo-meow/rss`):

```bash
cargo test --workspace                       # без сети: backend заменён wiremock, фикстуры в services/rss-server/fixtures
cargo clippy --workspace --all-targets -- -D warnings
APP_SERVICE__DEFAULT_HOST=alexandr-palchikov.seomeow.com APP_SERVICE__REQUIRE_EXTENSION=false cargo run -p rss-server
curl localhost:8080/rss
```

## Безопасность

- Сервис ходит только на backend из своей конфигурации; хост блога идёт в заголовок `X-Host` после проверки на символы имени хоста, ответ `/api/v1/extensions` больше 64 КБ отбрасывается. SSRF через `Host` нет.
- Текст поста экранируется, затем XML или JSON экранирует его ещё раз; управляющие символы выбрасываются (XML 1.0 их не допускает); ссылки `javascript:` становятся текстом.
- Страница для браузера: без скриптов, CSP `default-src 'none'`, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, follow`, `Cache-Control: private, no-store`.
- Нагрузка: не больше 32 одновременных запросов в backend на сервер, не больше 2000 хостов в кэше включений, `limit` не больше 50.
- В настройки с `x-public` не кладите ничего секретного: их отдаёт публичный API.

Уязвимость - по [правилам безопасности](../../SECURITY.md), не в открытом issue.

## Дорожная карта

1. Ревью и мёрж PR, деплой `rss-server` и маршрута `/rss`, `/atom`, `/feed.json` на edge, затем `RSS_LIVE = true` в кабинете.
2. Включение флагов на стенде, затем в продакшене; проверка нагрузки после снижения `s-maxage` до 300 с.
3. `x-public` в JSON Schema реестра и в документации манифеста.
4. Адрес ленты в `llms.txt` блога у включивших `rss`.
5. Ленты по тегу на встроенном сервисе - по отзывам авторов.

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, без доступа к ядру. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`.

1. **Описать `x-public` в схеме.** Сейчас ключ проходит как неизвестный.
   Готово, когда: в `registry/schema/extension.schema.json` у свойств настроек описан `x-public` (boolean, с описанием), `packages/sdk/src/manifest.ts` повторяет это, тест в `registry/test/registry.test.ts`: `x-public: "yes"` - ошибка, `x-public: true` у `rss` - проходит.
2. **Поле с `x-public` обязано иметь `default`.** Сервис подставляет значение по умолчанию, когда в `public` пусто или плохое значение.
   Готово, когда: `npm run registry:validate` падает на манифесте с `x-public` без `default` и с понятным текстом ошибки; тест в `registry/test/registry.test.ts`.
3. **Метод SDK для `/api/v1/extensions`.**
   Готово, когда: в `packages/sdk` есть `getEnabledExtensions()` с типом `Record<string, { enabled: boolean; public: Record<string, unknown> }>`, тест на 200, 404 и кривой ответ, строка в README SDK.
4. **Адреса лент в SDK.** Свои версии и боты собирают `https://<канал>.seomeow.com/rss` руками.
   Готово, когда: `feedUrls(channel)` в `packages/sdk/src/url.ts` возвращает `{ rss, atom, json }` для имени канала, ссылки `t.me` и адреса блога; тест в `packages/sdk/test`.
5. **Пример своей версии: лента по тегу.** Пример в `examples/` на SDK: RSS 2.0 по одному тегу с каноническими ссылками и экранированием.
   Готово, когда: пример запускается одной командой без ключей, есть тест, который проверяет экранирование `<` и `&` в заголовке, раздел в этой странице ссылается на пример.
