# Расширение `youtube-transcript`: расшифровка видео YouTube в посте

> **Что:** документация расширения `youtube-transcript` для разработчика и его ИИ-агента: что оно делает, как устроено, где код, как сделать свою версию, проверить её и предложить правку.
> **Дата:** 2026-11-30, обновлено 2026-12-01 (повторы при временных сбоях). Статус: stable (работает в продакшене для всех блогов, сейчас бесплатно); выключение по каналу - на ревью, флаги выключены. В манифесте `pricing: paid`, цена уточняется: витрина пишет «Платно, цена уточняется».
> **Главное:** если в посте есть ссылка на видео YouTube, backend SeoMeow (приватный) берёт субтитры видео у сервиса `transcript` (Python, приватный репозиторий `seo-meow/transcript`) и хранит их рядом с постом, а блог показывает под видео блок «Полный транскрипт видео». Расширение включено по умолчанию; после запуска автор сможет выключить его в кабинете: новые расшифровки не делаются, готовые скрываются из блога и API, но не удаляются, а включение возвращает их сразу. Настроек нет. В открытом репозитории - манифест, страница каталога, MCP (`get_post` отдаёт расшифровку) и SDK; извлечение и хранение закрыты.

## Что делает

**Автору канала.** Ничего настраивать не нужно: автор публикует в Telegram пост со ссылкой на видео YouTube, и вскоре на странице поста в блоге `https://<канал>.seomeow.com/post/<slug>` под плеером появляется расшифровка. Это полезно, когда видео - главное в посте: текст можно прочитать, скопировать и процитировать. Если видео чужие или расшифровки не нужны, автор выключает «Расшифровка YouTube» в кабинете (`/dashboard/extensions`). **Сегодня это бета:** выключение заработает после мёржа backend#37 и blogs#63 и включения флагов (см. «Статус»), а пока расшифровка работает для всех блогов, и витрина пишет «выключение в кабинете - скоро».

**Читателю.** Под видео - свёрнутый блок «Полный транскрипт видео». Его можно раскрыть и прочитать видео вместо просмотра, найти нужное место поиском по странице, прочитать без звука.

**Поисковикам и ИИ-ассистентам.** ИИ-ассистент через MCP (`get_post`) получает расшифровку вместе с текстом поста. На странице блога сегодня текст расшифровки попадает в HTML **только после раскрытия блока** (компонент Radix Accordion не выводит закрытое содержимое), поэтому поисковики его не видят. В blogs#63 за флагом `EXTENSIONS_RENDER=1` блок сделан на `<details>`: текст в HTML сразу, свёрнутый, без JavaScript. Что и когда проиндексировать, решает поисковик.

## Статус: stable, выключение по каналу - на ревью

| Часть | Где | Что работает в коде и покрыто тестами | Флаг (по умолчанию) |
|---|---|---|---|
| Поиск ссылок YouTube в посте | backend (приватный), `modules/post/resource` (`PostResourceProcessor`) | работает в продакшене: ссылка `http(s)://youtube.com/...` или `http(s)://www.youtube.com/...` в посте становится записью `posts_resources` типа `YOUTUBE_VIDEO`; голые адреса в тексте тоже (их превращает в ссылку `UrlResolverContentPreProcessor`) | нет |
| Получение расшифровки | backend `modules/post/resource-youtube-video-transcript` + сервис `seo-meow/transcript` | работает в продакшене: задача раз в 10 с берёт видео без расшифровки и без ошибки и вызывает `POST /api/transcript`; окончательная ошибка сервиса (нет субтитров, видео закрыто или не найдено) пишется в `error_reason`, видео больше не запрашивается; временный сбой (нет связи, таймаут, 429, 5xx) с 01.12.2026 повторяется, и только после 36 сбоев подряд (около 6 часов) видео получает `error_reason` (backend master, PR #44) | нет |
| Краткое содержание видео (`content`) | backend `modules/post/resource-youtube-video-content` | код есть, задача **не запускается** (регистрация закомментирована) и разрешена одному каналу; поле `content` сейчас пустое | закомментировано в коде |
| Показ в блоге | blogs (приватный), `components/content-block/ContentBlock.tsx`, `YouTubeVideoDetails.tsx` | работает в продакшене: под плеером блок «Полный транскрипт видео» (свёрнут, текст в HTML только после раскрытия) | нет |
| Текст расшифровки в HTML сразу | blogs, PR #63 (`TranscriptDetails`, `lib/youtubeTranscript.ts`) | `<details>` вместо аккордеона, абзацы те же, без клиентского JavaScript | `EXTENSIONS_RENDER=1` (выключен) |
| Выключение по каналу | backend, PR #37 (`YoutubeTranscriptSwitch`, `YoutubeTranscriptExtensionSwitch`, `ExtensionService.isOn`) | выключено: сервис расшифровок не вызывается, видео ждёт в очереди без ошибки; `GET /api/v1/posts/{slug}/resources` отдаёт видео с `transcript: null` и `content: null`; описание поста (ИИ) ведёт себя как до расширений, переключатель на него не влияет; включение снова показывает сохранённое и дозапрашивает пропущенное | `SEOMEOW_EXTENSIONS_ENABLED` выключен, `youtube-transcript` должен быть в `SEOMEOW_EXTENSIONS_AVAILABLE` |
| Включено по умолчанию | backend, PR #37 | `seomeow.extensions.default-on=indexnow,youtube-transcript`: канал без строки включён, выключение пишет строку и историю, «Удалить данные» снова включает | как выше |
| Карточка в кабинете | blogs, PR #63 | тумблер, текст «Включено» или «Выключено» (скрыты, не удалены, вернутся); без «Удалить данные расширения» | `NEXT_PUBLIC_EXTENSIONS_API` выключен |
| Строка в боте (`/extensions`) | post-bot (приватный), PR #36 | «Расшифровка YouTube» в списке включённых, пока расширение включено; кода под расширение нет, бот берёт состояние у backend | `EXTENSIONS_SYNC_ENABLED` выключен |
| Манифест, страница каталога, промпт ИИ-чата, MCP, SDK | seomeow-open (открытый) | «Как подключить», блок разработчика, `get_extension_setup`, `get_post` с расшифровкой, `getPostResources` в SDK | нет |

Что **не** работает сегодня: короткие ссылки `youtu.be/...` и `m.youtube.com/...` не распознаются (backend сравнивает начало адреса); краткое содержание не создаётся; разметки `VideoObject` (JSON-LD) с расшифровкой на странице поста нет.

## Архитектура

```mermaid
flowchart LR
  tg["Telegram-канал"] --> bot["post-bot / crawl-bot"]
  bot -- "Pulsar seomeow/tg/message" --> backend[("backend: posts, posts_resources, extension_installation")]
  backend -- "PostResourceProcessor: ссылка YouTube в посте -> строка YOUTUBE_VIDEO" --> backend
  task["задача раз в 10 с: PostResourceYoutubeVideoTranscriptService"] -- "видео без transcript и error_reason" --> backend
  task -- "канал выключил? YoutubeTranscriptSwitch -> ExtensionService.isOn" --> backend
  task -- "POST /api/transcript {url}" --> tr["сервис transcript: субтитры YouTube, выбор языка"]
  tr -- "{video_id, language, transcript}" --> task
  blogs["blogs: страница поста"] -- "GET /api/v1/posts/{slug}/resources (Host канала)" --> backend
  mcp["MCP get_post, SDK getPostResources"] -- "тот же публичный адрес" --> backend
  owner["Автор: кабинет /dashboard/extensions"] -- "PUT /api/v1/admin/extensions/youtube-transcript" --> backend
  reader["Читатель"] --> blogs
```

Поток данных:

1. Пост пришёл из Telegram или изменился. `PostResourceProcessor` (backend) обходит содержимое поста и для каждой ссылки, которая начинается с `http(s)://youtube.com` или `http(s)://www.youtube.com`, создаёт строку `posts_resources` (`resource_type = YOUTUBE_VIDEO`, `resource_id` = адрес ссылки). Строка создаётся всегда, включено расширение или нет: это очередь.
2. Задача `PostResourceYoutubeVideoTranscriptService` раз в 10 с выбирает строки без `transcript` и без `error_reason`. Одним запросом узнаёт каналы их постов и по одному чтению на канал спрашивает переключатель. Видео выключивших каналов пропускаются и остаются в очереди без ошибки.
3. Для остальных backend вызывает сервис `transcript`: `POST /api/transcript {"url": "<адрес>"}`. Сервис берёт субтитры YouTube (авторские или автоматические), язык выбирается по цепочке: язык видео, английский, русский, перевод. Ответ `{video_id, language, transcript, length}`; текст сохраняется в `transcript`. Окончательная ошибка (нет субтитров, видео закрыто или не найдено) сохраняется в `error_reason`, повторного запроса нет. Временный сбой сервиса (нет связи, таймаут, 408, 429, 5xx) не пишет ошибку: видео остаётся в очереди, сбои считаются в `ai_job_claims.failure_count`, и только после 36 сбоев подряд (около 6 часов) сохраняется `error_reason` (backend master, PR #44, 01.12.2026).
4. Блог на странице поста читает `GET /api/v1/posts/{slug}/resources` с хостом канала (кэш 60 с) и показывает расшифровку под плеером той же ссылки (сопоставление по id видео).
5. Выключено: тот же адрес отдаёт видео с `transcript: null` и `content: null`. Блог видит пустую расшифровку и блок не рисует; плеер ссылки из поста остаётся (это часть поста, не расширения). MCP `get_post` отдаёт `transcript: null`.
6. Состояние: в backend `youtube-transcript` в `seomeow.extensions.default-on`, поэтому канал, который ничего не сохранял, включён. Пока `SEOMEOW_EXTENSIONS_ENABLED=false` или id нет в `SEOMEOW_EXTENSIONS_AVAILABLE`, переключатель не активен: ни одного лишнего запроса, всё как до расширений. Состояние читается в отдельной транзакции только для чтения (`ExtensionService.isOn`, `REQUIRES_NEW`); ошибка чтения не ломает транзакцию вызывающего кода и считается «включено».

**События.** В манифесте `events` нет: это поле означает вебхуки, а встроенное расширение работает внутри ядра на своей таблице. Сторонняя версия со второй волной (ключи, установки, вебхуки) подпишется на `post.changed` и будет писать свой текст через API: тогда в её манифесте будут `events: [post.changed]`, право `webhooks` и, когда появится, `posts:write`.

## Где живёт код

| Что | Репозиторий | Путь | Контрибьютор может менять |
|---|---|---|---|
| Манифест | seomeow-open (открытый) | `registry/extensions/youtube-transcript/extension.yaml` | да, через PR с ревью |
| Страница в каталоге, «Как подключить», блок разработчика | seomeow-open | `site/src/guides.ts`, `site/src/render.ts` | да |
| Промпт «Настроить через свой ИИ-чат» | seomeow-open | `site/src/devprompt.ts` (`youtubeTranscriptSetupPrompt`) | да |
| MCP: `get_post` с расшифровкой, `get_extension_setup` | seomeow-open | `packages/mcp/src/server.ts`, `packages/mcp/src/setup.ts` | да |
| SDK: `getPostResources`, тип `YoutubeVideoResource` | seomeow-open | `packages/sdk/src/client.ts`, `packages/sdk/src/types.ts` | да |
| Тесты каталога, промпта, MCP | seomeow-open | `site/test/site.test.ts`, `site/test/platform.test.ts`, `packages/mcp/test/server.test.ts` | да |
| Поиск ссылок, хранение, публичный адрес ресурсов, переключатель | backend (приватный) | `modules/post/resource` (`PostResourceProcessor`, `PostResourceService`, `YoutubeTranscriptSwitch`, `PostResourceController`) | нет |
| Задача расшифровки и клиент сервиса | backend | `modules/post/resource-youtube-video-transcript`, `modules/transcript/client` | нет |
| Краткое содержание (выключено) | backend | `modules/post/resource-youtube-video-content` | нет |
| Связка с расширениями, default-on | backend | `src/main/java/com/seomeow/backend/extension/YoutubeTranscriptExtensionSwitch.kt`, `modules/extension` | нет |
| Сервис субтитров | seo-meow/transcript (приватный) | `app.py`, `src/` | нет |
| Показ в блоге, карточка кабинета | blogs (приватный) | `components/content-block/graphics/video-player/YouTubeVideoDetails.tsx` (аккордеон, сейчас в продакшене), `components/content-block/graphics/video-player/TranscriptDetails.tsx` (`<details>`, за `EXTENSIONS_RENDER=1`), `lib/youtubeTranscript.ts`, `lib/extensions/channel.ts` (`youtubeTranscriptCardView`) | нет |
| `/extensions` в боте | post-bot (приватный) | `services/bot/src/extensions.rs` | нет |

Правку извлечения или показа (новый формат ссылок, другой язык, разметка) предлагайте через форму «Обратная связь и идеи» на странице расширения или PR к манифесту и документации с описанием: команда сделает свою часть.

## Манифест

Файл: `registry/extensions/youtube-transcript/extension.yaml`.

| Поле | Значение | Зачем |
|---|---|---|
| `id` | `youtube-transcript` | имя папки, ключ в API расширений |
| `kind` | `builtin` | встроенный модуль SeoMeow |
| `categories` | `content`, `seo`, `geo` | разделы каталога |
| `sources` | `telegram` | откуда посты |
| `scopes` | `posts:read` | расширение читает посты; своё хранит в ядре |
| `events` | нет | `events` - это вебхуки; встроенное расширение работает внутри ядра |
| `settings` | нет | настраивать нечего, только включить или выключить |
| `status` | `stable` | работает в продакшене |
| `pricing` | `paid` | цена уточняется (решение команды SeoMeow): сейчас работает бесплатно для всех блогов, ограничения оплатой в продакшене нет; витрина пишет «Платно, цена уточняется» |
| `author` | SeoMeow (`seo-meow`) | встроенное расширение |
| `contributors` | alesharik, AlexanderAbramovPav, AleksandrPalchikov | по числу коммитов в `seo-meow/transcript` и модулях backend; внешних коммитов там нет |

### Настройки (`settings`)

Нет. Состояние «включено или выключено» хранит backend в `extension_installation` (`enabled`). Расшифровки хранятся в `posts_resources` (`transcript`, `content`, `error_reason`) и от состояния не зависят.

### Публичный ответ

`GET https://<канал>.seomeow.com/api/v1/posts/<slug>/resources` (через блог) или `GET /api/v1/posts/<slug>/resources` с заголовком `X-Host: <канал>.seomeow.com`:

```json
{ "resources": [
  { "type": "YoutubeVideoResource", "id": "https://www.youtube.com/watch?v=abc", "transcript": "Привет, это видео...", "content": null },
  { "type": "ImageResource", "id": "img-1", "alt": "Кот" }
] }
```

Выключено - то же, но `"transcript": null` и `"content": null` (поле `content` сейчас пустое у всех, но и заполненное скрывается).

## Включение, выключение, повторное включение

| Действие | Что происходит | Через сколько видно |
|---|---|---|
| По умолчанию | строки нет, канал включён: кабинет показывает тумблер включённым, бот - «Расшифровка YouTube» в списке | сразу |
| Выключить | backend пишет строку `enabled=false` и строку истории `disable`; задача не запрашивает новые расшифровки канала; API и блог отдают видео без расшифровки | API сразу; блог до 60 с (кэш ресурсов поста) плюс кэш страницы |
| Пока выключено | новые видео копятся в очереди без ошибки; описание поста (ИИ) не меняется: оно, как и до расширений, ждёт краткое содержание видео или ошибку, поэтому выключение не запускает генерацию заголовков, описаний и тегов у старых постов | - |
| Включить снова | `enabled=true`, строка истории `enable`; сохранённые расшифровки снова в API и блоге; видео, опубликованные пока было выключено, получают расшифровку следующими циклами задачи | API сразу, блог до 60 с |
| «Удалить данные расширения» | в кабинете кнопки нет: удаление строки снова включает расширение, а сами расшифровки лежат в другой таблице. Через API `DELETE /api/v1/admin/extensions/youtube-transcript/data` - канал снова включён | сразу |

След выключения: в блоге нет блока расшифровки, в API `transcript: null`, в кабинете «Выключено», бот не пишет «Расшифровка YouTube». Плеер видео из поста остаётся: это ссылка автора, не расширение. Данные не удаляются.

## Как сделать свою версию

Встроенная расшифровка живёт в ядре, поэтому своя версия - это отдельный сервис: он получает пост, находит ссылки на видео и делает что-то своё (другой источник текста, перевод, конспект, таймкоды). Свой текст он показывает у себя или, со второй волной, добавляет к посту через API.

```bash
npx create-seomeow-extension my-youtube-transcript --from youtube-transcript --github ваш-логин
```

Что получится (проверено на этой ветке): папка `my-youtube-transcript` с `extension.yaml`, где `forked_from: youtube-transcript`, `kind: service`, права `posts:read` и `webhooks`, событие `post.changed`, `endpoints.webhook_url`, `status: planned`, и сервис на Node (`src/server.js`) с проверкой подписи вебхуков и тестами; `npm install` и `npm test` проходят. Описание копируется из встроенного вместе с фразой «Включено для каждого блога по умолчанию; выключение в кабинете - скоро»: её нужно переписать под свою версию (см. задачу 1 ниже).

Логика - в `onEvent`: взять из события slug поста, прочитать пост через SDK (`client.getPost(slug)`), найти ссылки YouTube (`TextLink` в содержимом), получить текст своим способом. Что повторить из встроенного: не запрашивать повторно видео, для которого уже была ошибка; не делать работу для канала, где автор выключил версию; ограничить размер ответа (backend ограничивает ответ сервиса 128 МБ). Вебхуки от SeoMeow придут со второй волной; до неё событие можно проверить локально: `npm run send-test-event -- 42-test`.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт.

## Как проверить локально

Открытая часть (Node 20.19 или новее):

```bash
npm install
npx vitest run site packages/mcp registry   # страница youtube-transcript, промпт ИИ-чата, MCP get_post и get_extension_setup, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/  ->  карточка «Расшифровка YouTube»
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Мок публичного ответа для своей версии, MCP или теста - JSON из раздела «Публичный ответ»: включено - с `transcript`, выключено - `transcript: null`. Так тесты MCP подменяют `fetch` (`packages/mcp/test/server.test.ts`).

Сервис `transcript` (только для команды, нужен доступ к `seo-meow/transcript`): `pip install -r requirements-dev.txt && pytest`; запросы к YouTube в тестах замоканы.

Backend (только для команды): модули тестируются без сети, переключатель и база - подделки и Testcontainers:

```bash
./gradlew :post-resource:test :post-resource-youtube-video-transcript:test :extension-service:test
# Testcontainers через colima: DOCKER_HOST=unix://$HOME/.colima/default/docker.sock TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock
```

## Безопасность

- Адрес видео приходит из поста автора. Backend передаёт его только сервису `transcript` по адресу из своей конфигурации (`transcript.client.base-url`), сам по ссылке не ходит. Сервис тоже не ходит по ссылке: он извлекает из адреса только id видео (`youtube.com`, `youtu.be`, `m.youtube.com`, `/embed/`) и запрашивает субтитры у YouTube по этому id; адрес без id - ошибка.
- Ответ сервиса ограничен 128 МБ (`transcript.client.max-response-size`). Текст ошибки сервиса сохраняется в `error_reason` и наружу не отдаётся: публичный ответ содержит только `id`, `transcript`, `content`.
- Блог выводит расшифровку как текст (React экранирует), без HTML из расшифровки.
- Выключение не удаляет данные: это сделано намеренно, чтобы включение возвращало всё. Если автору нужно стереть расшифровки совсем, это сейчас делает команда вручную; кнопки нет.
- Ошибка чтения состояния считается «включено» (как до расширений): сбой базы не прячет расшифровки, но на время сбоя выключивший канал может получить новые расшифровки (они будут скрыты, когда чтение вернётся). Чтение идёт в своей транзакции (`REQUIRES_NEW`, только чтение): упавшее чтение откатывает только себя, поэтому публичный `/resources` и задача расшифровок не получают `UnexpectedRollbackException`. Цена - второе соединение из пула на время чтения. Проверено тестом на Postgres (`ExtensionIsOnTransactionTest`: таблица переименована на время чтения).
- Выключение не трогает описание поста (ИИ): готовность поста к описанию от переключателя не зависит. Иначе первое выключение запустило бы генерацию заголовка, описания и тегов у всех старых постов канала с видео (сейчас все они ждут краткое содержание, задача которого выключена), а включение не вернуло бы прежние.
- Если `youtube-transcript` есть в `SEOMEOW_EXTENSIONS_AVAILABLE`, но нет в `SEOMEOW_EXTENSIONS_DEFAULT_ON`, у всех каналов без строки расширение выключено и расшифровки пропадут из блогов. Backend пишет об этом предупреждение при старте; переменная заменяет весь список, поэтому в ней должны быть `indexnow,youtube-transcript`.

Уязвимость - по [правилам безопасности](../../SECURITY.md), не в открытом issue.

## Дорожная карта

1. Ревью и мёрж: backend#37 (переключатель, default-on), blogs#63 (карточка, текст расшифровки в HTML), затем `youtube-transcript` в `SEOMEOW_EXTENSIONS_AVAILABLE` и включение флагов на стенде.
2. Короткие ссылки `youtu.be` и `m.youtube.com` в `PostResourceProcessor` (backend), с тем же id видео, чтобы не было дублей.
3. Разметка `VideoObject` (JSON-LD) с `transcript` на странице поста, чтобы поисковики связывали текст с видео.
4. Краткое содержание видео (`content`) для всех каналов: сейчас задача выключена; нужна оценка стоимости ИИ.
5. Кнопка «Удалить расшифровки» с подтверждением, которая стирает `transcript` канала, а не только строку установки.
6. Повторный запрос расшифровки по кнопке автора, если субтитры появились позже ошибки.

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, без доступа к ядру. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`.

1. **Описание своей версии без фраз встроенного.** `--from youtube-transcript` копирует «Включено для каждого блога по умолчанию; выключение в кабинете - скоро», что неверно для чужого сервиса.
   Готово, когда: генератор (`packages/mcp/src/scaffold.ts`, `scaffoldExtension`: там описание копируется из встроенного; `forkDefaults` отдаёт только `id` и `name`) убирает из описания форка предложения про «по умолчанию» и «в кабинете» (или ставит заглушку «Опишите, что делает ваша версия»), тест в `packages/create-extension/test` на `--from youtube-transcript` и `--from indexnow`.
2. **Id видео из любой ссылки YouTube в SDK.** Своим версиям и MCP нужен один разбор ссылок.
   Готово, когда: в `packages/sdk/src` есть `youtubeVideoId(url)`: `youtube.com/watch?v=`, `youtu.be/`, `m.youtube.com`, `/embed/`, `/shorts/` дают id, чужой хост и мусор - `null`; тесты в `packages/sdk/test` на каждый вид и на `https://evil.example/watch?v=abc`.
3. **MCP: расшифровка видео поста целиком по частям.** Сейчас `get_post` обрезает расшифровку до 8000 знаков.
   Готово, когда: тул `get_post_transcript` (канал, slug, `offset`, `limit` до 8000) отдаёт кусок расшифровки и общий размер, только хосты `*.seomeow.com`, тест с моком fetch: два куска подряд склеиваются в исходный текст, выключенное расширение (`transcript: null`) - понятный ответ «расшифровки нет».
4. **Пример своей версии с таймкодами.** Пример в `examples/` на шаблоне: вебхук `post.changed` → чтение поста через SDK → ссылки YouTube → текст с таймкодами из своего источника (в примере - фикстура).
   Готово, когда: пример запускается одной командой без ключей SeoMeow и без сети, тест проверяет, что для поста без видео ничего не делается, а для поста с двумя видео - два результата; эта страница ссылается на пример.
5. **Английская версия этой страницы.**
   Готово, когда: `docs/extensions/youtube-transcript.en.md` повторяет разделы, сайт собирает её и ссылается со страницы на английском, проверка ссылок проходит.
