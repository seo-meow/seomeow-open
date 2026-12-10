# Расширение `sitemap`: карта сайта блога

> **Что:** документация расширения `sitemap` для разработчика и его ИИ-агента: что оно делает, как устроено, где код, что можно доработать в открытой части, как проверить и предложить правку.
> **Дата:** 2026-12-01. Статус: stable, основа (всегда включено, выключить нельзя). Работает в продакшене на каждом поддомене блога.
> **Главное:** каждый блог `https://<канал>.seomeow.com` отдаёт две карты сайта: `/sitemap.xml` (главная, разделы, подборки, месяцы и посты за последние 90 дней) и `/sitemap-archive.xml` (посты старше). Обе записаны в `robots.txt`, а индекс `seomeow.com/sitemap.xml` перечисляет карты всех блогов. Посты, закрытые от поиска, в карту не попадают. Карту строит приватный репозиторий `blogs` (Next.js) из публичного списка постов. Расширение - основа: API расширений отдаёт его с `core: true`, выключение - 409, в кабинете и на витрине метка «Основа, всегда включено».

## Что делает

**Автору канала.** Ничего настраивать не нужно. Как только канал подключён к SeoMeow и у него есть блог, у блога есть карта сайта. Новый пост попадает в неё сам (кэш до 10 минут). Если пост закрыт от поиска (короткий, анонс чужой статьи, реклама, розыгрыш или ручной noindex в кабинете), его в карте нет; кабинет, раздел «Посты и аналитика», колонка «Поиск» объясняет почему. Выключить карту нельзя: без неё поисковики находят посты хуже.

**Читателю.** Напрямую ничего: карта - файл для поисковиков. Читатель быстрее находит пост в поиске.

**Поисковикам.** Стандартный `<urlset>` (sitemaps.org 0.9) на хосте блога. `lastmod` у каждого адреса - дата самого нового поста, который показывает эта страница, а не время запроса: поисковик не учится игнорировать поле. Google получает карту ещё и напрямую: сервис `indexnow` (расширение `indexnow`) отправляет `<blog>/sitemap.xml` в Google Search Console.

## Статус: stable, основа

| Часть | Где | Что работает | Флаг |
|---|---|---|---|
| `/sitemap.xml`, `/sitemap-archive.xml` на каждом хосте блога | blogs (приватный), `app/sitemap.xml/route.ts`, `app/sitemap-archive.xml/route.ts`, `lib/sitemaps.ts`, `utils/sitemapXml.ts` | работает в продакшене. Проверено 01.12.2026 на 4 блогах (`alexandr-palchikov`, `themistervo`, `whrdata`, `digitalvc`): 200, `application/xml`, все адреса на хосте своего блога; несуществующий поддомен - 404 | нет |
| `robots.txt` со ссылками на обе карты и `Host` | blogs, `app/robots.ts` | работает: `Sitemap: https://<хост>/sitemap.xml`, `Sitemap: https://<хост>/sitemap-archive.xml` | нет |
| Индекс карт всех блогов | `seomeow.com/sitemap.xml` (landing-server, приватный) | работает: перечисляет карты каждого блога с `lastmod` из заголовка `X-Newest-Real-Post` | нет |
| «Основа»: всегда включено, 409 на выключение | backend (приватный), модуль `extension`, PR #37 | `seomeow.extensions.core=sitemap,llms-txt,ads-erid`: в списке у каждого канала `core: true`, `enabled: true`; `PUT … {"enabled": false}` - 409 `extension-core-always-enabled` | `SEOMEOW_EXTENSIONS_ENABLED` выключен |
| Метка в кабинете | blogs, PR #63 (`lib/extensions/core.ts`, `ExtensionsOverview.tsx`, `LiveExtensionControls.tsx`) | «Основа, всегда включено» вместо переключателя, с переключателями и без; текст и ссылки на файлы своего блога; без «Удалить данные» | метка видна всегда; переключатели других расширений - `NEXT_PUBLIC_EXTENSIONS_API` |
| Манифест, витрина, промпт ИИ-чата, MCP | seomeow-open (открытый) | метка «Основа, всегда включено» на карточке и странице, шаги, «Проверь на своём канале» (три ссылки), промпт ИИ-чата | нет |

Что **не** проверено: время ответа. 01.12.2026 запросы к `alexandr-palchikov.seomeow.com/sitemap.xml` то отвечали за 1 с, то не отвечали за 60-90 с (без ответа вообще); остальные блоги - 1-50 с. Причина не разбиралась (кэш индекса постов, edge). Это вопрос эксплуатации, не кода расширения.

## Архитектура

```mermaid
flowchart LR
  tg["Telegram-канал"] --> backend[("backend: посты")]
  backend -- "GET /api/v1/posts (индекс постов, кэш)" --> blogs["blogs: Next.js, один инстанс на все хосты"]
  crawler["Поисковик"] -- "GET /robots.txt" --> blogs
  crawler -- "GET /sitemap.xml, /sitemap-archive.xml (Host = блог)" --> blogs
  landing["seomeow.com/sitemap.xml (landing-server)"] -- "читает карты и X-Newest-Real-Post" --> blogs
  idx["indexnow: indexer-google"] -- "sitemaps.submit baseLink/sitemap.xml" --> gsc["Google Search Console"]
  owner["Кабинет /dashboard/extensions"] -- "метка «Основа», ссылки на файлы" --> blogs
  ext["API расширений backend"] -. "core: true, 409 на выключение; blogs карту по нему не проверяет" .-> owner
```

Поток данных:

1. Запрос `GET /sitemap.xml` приходит на `https://<канал>.seomeow.com`. blogs берёт хост из запроса (`getHost`), поэтому один инстанс обслуживает все блоги, а адреса в карте всегда на хосте этого блога.
2. Нет блога на этом хосте (неизвестный или заблокированный канал) - 404, как у любой страницы.
3. blogs берёт индекс постов канала (кэш в `lib/openpi.ts`), подборки и решает по каждому посту, открыт ли он для поиска (`lib/thinPost.ts`, `isRealPost`: текстовые правила, решение админа важнее).
4. `/sitemap.xml`: `/`, `/blog`, `/blog/archive`, `/tags`; подборки, где достаточно открытых постов (без второй из пары дублей); первые страницы месяцев с открытыми постами; открытые посты за последние 90 дней. `/sitemap-archive.xml`: открытые посты старше 90 дней, а если таких нет - один адрес `/blog/archive`.
5. В блоге нет ни одного открытого поста - карта из одной главной без `lastmod` (пустой `<urlset>` - ошибка Search Console).
6. Backend недоступен - 503 с `Retry-After: 600` и `no-store`: заглушку карты edge закэшировал бы как «в блоге нет постов».
7. Ответ: `Cache-Control: public, max-age=0, s-maxage=600, stale-while-revalidate=86400`, заголовки `X-Newest-Real-Post` и `X-Post-Index-Fetched-At` для индекса на seomeow.com.

**Почему основа.** Карту отдаёт маршрут блога, а не слот расширения: blogs не спрашивает API расширений перед ответом, и настройка backend её не отключит (тест `tests/coreExtensions.test.ts` в blogs проверяет, что маршруты не читают API расширений). Рендерер `sitemap` в blogs ничего не добавляет в слоты страниц.

**События.** В манифесте `events` нет: карта строится по запросу из списка постов, вебхуки ей не нужны.

## Где живёт код

| Что | Репозиторий | Путь | Контрибьютор может менять |
|---|---|---|---|
| Манифест | seomeow-open (открытый) | `registry/extensions/sitemap/extension.yaml` | да, через PR с ревью |
| Страница каталога, метка «Основа», «Как подключить», блок разработчика | seomeow-open | `site/src/guides.ts` (`CORE_IDS`, `GUIDES.sitemap`), `site/src/render.ts`, `site/src/catalog.ts` | да |
| Промпт «Настроить через свой ИИ-чат» | seomeow-open | `site/src/devprompt.ts` (`coreSetupPrompt`) | да |
| Шаги через MCP (`get_extension_setup`) | seomeow-open | `packages/mcp/src/setup.ts` | да |
| Маршруты карт, правила «открыт для поиска» | blogs (приватный) | `app/sitemap.xml/route.ts`, `app/sitemap-archive.xml/route.ts`, `lib/sitemaps.ts`, `lib/archive.ts`, `lib/thinPost.ts`, `utils/sitemapXml.ts`, `app/robots.ts` | нет |
| Метка в кабинете | blogs (приватный) | `lib/extensions/core.ts`, `components/cms/extensions/*.tsx` | нет |
| Список основы, 409 | backend (приватный) | `modules/extension` (`seomeow.extensions.core`) | нет |
| Индекс карт seomeow.com | landing-server (приватный) | - | нет |
| Сервис `seo-meow/sitemapper` (Rust) | приватный | генератор карт по событиям Pulsar (`/sitemap.xml`, `/sitemap-service.xml`, `/sitemap-{index}.xml` по README); карты на поддоменах блогов отдаёт blogs, а не он | нет |

Правку самой карты (новый тип страниц, другой срок «свежих» постов) предлагайте через форму «Обратная связь и идеи» на странице расширения или в issue: команда сделает свою часть.

## Манифест

Файл: `registry/extensions/sitemap/extension.yaml`.

| Поле | Значение | Зачем |
|---|---|---|
| `id` | `sitemap` | имя папки, ключ в API расширений |
| `kind` | `builtin` | встроенный модуль SeoMeow |
| `categories` | `seo` | раздел каталога |
| `sources` | `telegram` | откуда посты |
| `scopes` | `posts:read` | карта строится из публичного списка постов |
| `events` | нет | вебхуки не нужны |
| `settings` | нет | настраивать нечего |
| `status` | `stable` | работает в продакшене |
| `author` | SeoMeow (`seo-meow`) | встроенное расширение |
| `contributors` | alesharik, AlexanderAbramovPav | по коммитам в `seo-meow/sitemapper` и картах в `blogs`; внешних коммитов там нет |

«Основа» - не поле манифеста, а список в конфигурации backend (`seomeow.extensions.core`) и такой же список в витрине (`CORE_IDS` в `site/src/guides.ts`) и кабинете (`CORE_IDS` в `lib/extensions/core.ts` blogs). Сторонняя версия основой не бывает.

### Настройки (`settings`)

Нет.

## Включение, выключение, повторное включение

| Действие | Что происходит |
|---|---|
| По умолчанию | включено у каждого канала без строки в `extension_installation`; `GET /api/v1/admin/extensions` отдаёт `{ "id": "sitemap", "enabled": true, "core": true }`; публичный `GET /api/v1/extensions` перечисляет `sitemap` |
| Выключить | нельзя: переключателя нет; `PUT /api/v1/admin/extensions/sitemap {"enabled": false}` - 409 `extension-core-always-enabled`, ничего не сохраняется, история не пишется |
| Включить снова | не нужно: всегда включено. Строка, выключенная до того, как id стал основой, показывается включённой |
| «Удалить данные расширения» | в кабинете кнопки нет (настроек нет); через API `DELETE …/sitemap/data` сбрасывает строку, расширение остаётся включённым |

След выключения: не бывает. Даже если backend настроен без `sitemap` в списке основы, кабинет показывает метку, а блог отдаёт карту.

## Как сделать свою версию

Карта на хосте `*.seomeow.com` принадлежит SeoMeow: своя версия не может её заменить. Своя версия имеет смысл для своего сайта автора (зеркало блога на своём домене) или для дополнительной карты (например, только посты одной подборки).

```bash
npx create-seomeow-extension my-sitemap --from sitemap --github ваш-логин
```

Что получится (проверено 01.12.2026): папка `my-sitemap` с `extension.yaml`, где `forked_from: sitemap`, `kind: service`, `status: planned`, права `posts:read` и `webhooks`, событие `post.changed`, и сервис на Node с проверкой подписи вебхуков; `npm test` - 6 из 6. Логика: по `post.changed` (или по расписанию) прочитать `GET https://<канал>.seomeow.com/api/v1/posts?page=…&size=…`, перевести адреса на свой домен и отдать `<urlset>`. Что повторить из встроенной карты: `lastmod` по дате поста, а не по времени запроса; 503 вместо пустой карты при сбое API; не включать посты, закрытые от поиска.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт.

## Как проверить локально

Открытая часть (Node 20.19 или новее):

```bash
npm install
npx vitest run site packages/mcp registry   # метка «Основа», страница sitemap, промпт ИИ-чата, MCP, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/  ->  карточка Sitemap (метка «Основа, всегда включено»)
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Проверка на живом блоге (только чтение):

```bash
curl -s https://alexandr-palchikov.seomeow.com/robots.txt | grep -i sitemap
curl -s https://alexandr-palchikov.seomeow.com/sitemap.xml | grep -c '<loc>'
curl -sI https://alexandr-palchikov.seomeow.com/sitemap.xml | grep -i 'x-newest-real-post\|cache-control'
```

Мок ответа API расширений для теста своей версии или кабинета (так backend отдаёт основу):

```json
[{ "id": "sitemap", "enabled": true, "settings": {}, "updatedAt": null, "core": true }]
```

Карту в blogs проверяют `tests/archive.test.ts`, `tests/emptyBlog.test.ts` и `tests/coreExtensions.test.ts` (только для команды: `yarn test`, Node 22).

## Безопасность

- Карта строится только из публичного списка постов: в неё не попадает ничего, чего нет на открытых страницах блога. Скрытые и модерируемые посты (реклама с erid) API не отдаёт.
- Хост берётся из запроса, но только как имя блога: для хоста без блога ответ 404, чужой хост в карту не попадает.
- Нет параметров запроса, нет записи: поверхность атаки - чтение.
- `/api/`, `/front-api/`, `/dashboard` закрыты в `robots.txt`.
- Сбой backend не превращается в пустую карту: 503 без кэша.

Уязвимость - по [правилам безопасности](../../SECURITY.md), не в открытом issue.

## Дорожная карта

1. Ревью и мёрж: backend#37 (список основы, 409), blogs#63 (метка в кабинете), seomeow-open#1 (метка на витрине).
2. Разобрать медленные ответы карты на части блогов (см. «Статус»).
3. Карта картинок (`image:image`) для постов с фото - после решения команды.
4. Карта на своём домене автора - вместе с расширением `custom-domain`.

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, без доступа к ядру. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`.

1. **Адреса файлов блога в SDK.** Своим версиям и MCP нужны адреса служебных файлов блога.
   Готово, когда: в `packages/sdk/src/url.ts` есть `blogFileUrls(channel)` → `{ sitemap, sitemapArchive, robots, llms }` на `https://<канал>.seomeow.com` (через `channelBaseUrl`); тесты на `Some_Channel` (`some-channel.seomeow.com`) и на невалидное имя (ошибка).
2. **Проверка поста в карте через MCP.** Автор спрашивает ИИ-чат «попал ли пост в sitemap».
   Готово, когда: тул `check_sitemap` в `packages/mcp` берёт канал и slug, читает обе карты (только хосты `*.seomeow.com`, как остальные тулы), отвечает «есть в sitemap.xml / в архиве / нет» и при «нет» советует открыть колонку «Поиск» в кабинете; тест с моком fetch и тест на чужой хост.
3. **Пример карты для своего домена.** Пример в `examples/` на шаблоне: читает публичный API канала и отдаёт `<urlset>` с адресами на своём домене.
   Готово, когда: пример запускается одной командой без ключей SeoMeow, тест с моком API проверяет адреса, `lastmod` по дате поста и 503 при сбое API; эта страница ссылается на пример.
4. **Английская версия этой страницы.**
   Готово, когда: `docs/extensions/sitemap.en.md` повторяет разделы, сайт собирает её, проверка ссылок проходит.
