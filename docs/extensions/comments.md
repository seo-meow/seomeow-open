# Расширение `comments`: обсуждение из Telegram под постом на сайте

> **Что:** документация расширения `comments` для разработчика и его ИИ-агента: что работает сегодня и как это запустить, как устроен рабочий минимум, что осталось до продукта (целевая архитектура, модель данных, приёмочные тесты) и какие задачи можно взять в открытом репозитории.
> **Дата:** 2026-12-01. Статус: beta. Работает и проверено на настоящем канале: сервис `extensions/comments` в этом репозитории (без ключа: публичный API блога через `@seomeow/sdk` и публичная страница виджета обсуждения Telegram) и рендерер слота `post-bottom` в блоге за флагом (PR в blogs, ждёт ревью; в браузере проверен локально на production-сборке блога с моком backend, на стенде - нет). Ни в одном блоге SeoMeow не включено: backend не знает id `comments`, пока команда не добавит его в `SEOMEOW_EXTENSIONS_AVAILABLE`.
> **Главное:** обсуждение поста берётся из привязанной группы обсуждений канала. Шаг 1 - официальный виджет Telegram под постом (iframe с t.me) и кнопка «Обсудить в Telegram». Шаг 2 - список в HTML страницы с разметкой schema.org `Comment` внутри `BlogPosting` (не `DiscussionForumPosting`: Google прямо относит «статью или блог, написанные владельцем сайта (даже с комментариями)» к недопустимым случаям). Сегодня список читается со страницы `t.me/<канал>/<пост>?embed=1&discussion=1`; продуктовый источник - MTProto в crawl-bot (`messages.getReplies`, задача C1). До включения в блогах нужно решение команды о публикации имён комментаторов.

## Что работает сегодня

Проверено 2026-12-01 на блоге `alexandr-palchikov.seomeow.com` (канал `Alexandr_Palchikov`, привязанная группа обсуждений): 8 последних постов, у 4 есть комментарии, у 3 их ещё нет, у одного Telegram не открывает обсуждение (`no_discussion`) - под ним только кнопка.

Запуск (Node 20+, из корня репозитория после `npm install`):

```bash
cd extensions/comments
npm run status                          # выключено по умолчанию, настройки по умолчанию
npm run demo                            # выключено: "the comments extension is off", ничего не запрашивается
npm run enable                          # включить (настройки и скрытые комментарии сохраняются при выключении)
npm run cli -- set view list            # список в HTML вместо виджета Telegram
npm run demo -- --blog https://alexandr-palchikov.seomeow.com --posts 8
#   -> out/index.html (посты с обсуждением, виджет Telegram под спойлером), out/comments.json, out/jsonld.json
npm run serve -- --port 8797            # HTTP-сервис на 127.0.0.1
#   GET /                      страница с последними постами и их обсуждением
#   GET /api/comments/<slug>   JSON: view (что показано, что скрыто и почему), html, jsonLd
#   GET /embed/<slug>          HTML-фрагмент под пост: виджет или список + JSON-LD
#   GET /health
npm run cli -- hide 205 803             # скрыть комментарий 803 поста 205 с сайта (в Telegram он остаётся)
npm run disable                         # выключить: все маршруты отвечают 404 extension-off, запросов нет
npm run cli -- post 10 --source fixture             # без сети вообще: вымышленный блог demo-channel.seomeow.com
npm run demo -- --source fixture --posts 3          #   и его обсуждения из test/fixtures: 10 ok, 11 empty, 12 no_discussion
```

`--source fixture` подменяет и источник обсуждений (`test/fixtures/*.html`), и публичный API блога (`test/fixtures/api-*.json`, `fixtureBlogFetch`): наружу не уходит ни один запрос, вместе с `--blog` этот режим не запускается. Без него сервис читает настоящий блог и t.me.

Два режима показывают разное. `view: telegram_widget` (по умолчанию) - iframe, который рисует сам Telegram: там полные имена и аватары комментаторов, настройки имён и скрытие комментариев к нему не применяются. `view: list` - HTML этого сервиса, к нему применяются все настройки ниже. По умолчанию рядом с именем фото профиля из Telegram (решение владельца от 2026-12-01; выключается `show_avatars: false`, при анонимных именах фото нет). Сервис скачивает фото один раз, хранит под хешем содержимого и отдаёт с `/avatars/<хеш>.<расширение>`: временные ссылки Telegram на фото в HTML, JSON и JSON-LD не попадают. Username и id в список не попадают даже в данных.

Что видит человек в `view: list`: страницу, где под каждым постом блога - «Обсуждение в Telegram»: имя комментатора в выбранном виде («Только имя» по умолчанию), дата со ссылкой на комментарий в Telegram, ответы с отступом, ответ автора с меткой «Автор», ветка с ответом автора первой с пометкой «Ответ автора», у каждого комментария «Ответить» (ссылка на эту ветку в Telegram), счётчик комментариев в заголовке, «Ещё N в Telegram», если показано не всё, и кнопка «Обсудить в Telegram». Под спойлером - официальный виджет Telegram того же поста. В HTML у каждого поста `<script type="application/ld+json">` с `BlogPosting` и вложенными `Comment`.

Ключ не нужен. `.env.example` описывает переменные: файл состояния, источник (`telegram-embed`, `fixture`, `mtproto`), блог, порт, время кэша. Тесты: `npx vitest run extensions/comments` (24 сценария: разбор страницы Telegram, отсутствие username и id в данных, нет группы и нет комментариев, правила модерации и имён, экранирование, виджет, JSON-LD, выключено по умолчанию и без запросов, повторное включение с сохранёнными настройками, сброс, ошибки t.me и блога, не настроенный источник mtproto, кэш, CLI, офлайн-режим без единого сетевого запроса, скрытие комментария вместе с ответами, битый percent-encoding в slug -> 400).

В блоге (blogs, ветка `extensions-render`, PR ждёт ревью): рендерер `lib/extensions/render/comments.ts` кладёт в слот `post-bottom` страницы поста официальный виджет Telegram (клиентский компонент `telegramDiscussion.ts` добавляет скрипт `telegram-widget.js` при монтировании, поэтому виджет работает и после перехода внутри сайта). Условия: `EXTENSIONS_RENDER=1` и backend отвечает `comments` включённым для хоста. CSP разрешает `https://telegram.org` (скрипт) и `https://t.me` (iframe) только при `EXTENSIONS_RENDER=1`. `view: list` в блоге пока ничего не выводит (нужен сервис, следующий шаг). Проверено: `node --test` (рендерер, слот, CSP), SSR - в HTML страницы поста есть блок виджета и CSP с Telegram. В браузере (2026-12-01): на `next dev --turbopack` страница не гидрируется вовсе, даже с выключенным флагом, поэтому проверяли production-сборку (`next build` + `next start`, `EXTENSIONS_RENDER=1`, мок backend отвечает `comments` включённым, остальное - чтение настоящего публичного API): React гидрируется, `telegramDiscussion.ts` добавляет `telegram-widget.js`, под кнопкой «Обсудить в Telegram» появляется iframe `t.me/Alexandr_Palchikov/205?embed=1&discussion=1...&dark=1` высотой около 400 px с настоящими комментариями; после перехода внутри сайта на другой пост виджет пересобирается для него, без дубля. Не проверено: стенд с настоящим backend (за командой).

### Пример на витрине

Кнопка «Посмотреть пример» на странице расширения ведёт на `demo/comments/`: настоящий пост блога alexandr-palchikov.seomeow.com («Другая игра», пост 172) с его обсуждением из группы канала, снятым 08.12.2026. Страница собрана по принципу «показывай, не рассказывай» (`site/demo-pages/comments.ts`):

| Блок страницы | Что показывает |
|---|---|
| Первый экран | вывод с числами из снимка (7 комментариев под постом, 3 ответа автора, 8 в Telegram, 1 отсеял фильтр) и одна кнопка подключения |
| Пост в рамке браузера | начало поста и под ним список `view: list` так, как его рисует сервис |
| «Поисковик получает все 7 комментариев» | JSON-LD деревом: кто ответил кому; разметка целиком - под спойлером |
| Список или виджет Telegram | что даёт каждый вид; код виджета для этого поста - под спойлером. Сам виджет на странице не запускается: его скрипт грузится с telegram.org, а на витрине нет внешних скриптов |
| Внизу | «Как собран пример» под спойлером, повторная кнопка, источники одним блоком |

Копия лежит в `extensions/comments/demo/alexandr_palchikov/` (ответы публичного API блога и страница обсуждения `t.me/...?embed=1&discussion=1`), поэтому витрина собирается без сети. Комментаторы - чужие люди, репозиторий публичный: в копии они обезличены («Читатель 1», «Читатель 2» по порядку появления, один человек - один номер), без имён, ссылок на профили, фото, буквенных аватаров и id Telegram; имя группы обсуждений канала и ответы автора остаются.

Обновить копию: `npx tsx --conditions=source extensions/comments/src/demo-site.ts snapshot` (сеть; Telegram иногда отдаёт страницу без имён, снимок тогда повторяет запрос), затем `npm run site:build`. Тесты: `extensions/comments/test/demo-site.test.ts` (обезличивание, в сохранённой копии только «Читатель N» и имя канала, сборка офлайн) и `site/test/platform.test.ts` (первый экран, кнопки, JSON-LD, в сборке только «Читатель N» и автор, нет внешних скриптов, ссылок на профили и фото).

Скриншоты: [1280](../screenshots/comments-demo/comments-1280-light.png), [1280 тёмная](../screenshots/comments-demo/comments-1280-dark.png), [375](../screenshots/comments-demo/comments-375-light.png), [375 тёмная](../screenshots/comments-demo/comments-375-dark.png), [первый экран 375](../screenshots/comments-demo/comments-375-light-first-screen.png).

## Архитектура рабочего минимума

```mermaid
flowchart LR
  blog["Блог SeoMeow: публичный API /api/v1/channel, /api/v1/posts/{slug}"] -- "@seomeow/sdk" --> svc["extensions/comments: CommentsService"]
  tg["t.me/<канал>/<пост>?embed=1&discussion=1"] -- "telegramEmbedSource (parse.ts)" --> svc
  state[(".data/state.json: вкл/выкл, настройки, скрытые")] --> svc
  svc -- "buildView: имена, спам, лимит, скрытые" --> view["ThreadView"]
  view --> html["HTML: список или виджет + кнопка"]
  view --> ld["JSON-LD: BlogPosting.comment"]
  render["blogs: comments.ts, слот post-bottom"] -- "виджет Telegram (iframe t.me)" --> reader["Читатель"]
```

| Файл | Что делает |
|---|---|
| `src/parse.ts` | разбор страницы виджета обсуждения: id, ответ на, отображаемое имя, текст, дата, «изменено»; ссылка на фото профиля (только для копии у сервиса); username, ссылки на профиль и id собеседника не читаются в модель |
| `src/sources.ts` | источники: `telegramEmbedSource` (живые данные, без ключа; повторяет запрос, если Telegram отдал пустое имя), `fixtureSource` и `fixtureBlogFetch` (офлайн: обсуждения и публичный API блога из файлов), `mtprotoSource` (заглушка с понятной ошибкой до C1), `cachedSource` (5 минут) |
| `src/moderate.ts` | настройки и решения владельца -> что видно: скрыто владельцем (вместе с ответами на этот комментарий, `parent_hidden`; ответ на комментарий, скрытый правилом, остаётся и показывается без отступа), ручная модерация, приглашения `t.me/+`, больше двух ссылок, повтор, короче `min_length`, лимит; ответы автора не фильтруются |
| `src/render.ts` | список (экранирование, ссылки `ugc nofollow`), официальный виджет, кнопка, JSON-LD (`<` экранирован) |
| `src/state.ts` | состояние установки как строка `extension_installation`: выключено по умолчанию, выключение не стирает настройки, `reset` стирает |
| `src/service.ts` | сервис и HTTP-маршруты; пока выключено, ни блог, ни Telegram не запрашиваются |
| `src/net.ts` | `fetch`, который пробует следующий адрес: у `*.seomeow.com` два A-адреса, из некоторых сетей один из них может не отвечать, а Node подключается только к первому |

Известные ограничения минимума: страница виджета - разметка Telegram, не API (тесты фиксируют структуру на 2026-12-01); читаются последние до 100 комментариев с текстом, медиа и стикеры пропускаются; имя комментатора Telegram иногда отдаёт пустым (показывается «Читатель»); автор, ответивший от имени группы обсуждений, узнаётся по названию группы, содержащему название канала; удаление в Telegram видно на сайте при следующем чтении (кэш 5 минут).

## Статус по частям

| Часть | Где | Что есть сегодня | Что нужно до продукта | Кто |
|---|---|---|---|---|
| Сервис: чтение, правила, HTML, JSON-LD | seomeow-open `extensions/comments` | работает, 24 теста, прогон на живом блоге, офлайн-режим | выкладка сервиса, если блог будет брать список у него (решение, где он живёт) | команда: инфраструктура |
| Виджет под постом в блоге | blogs#63 `lib/extensions/render/comments.ts`, `telegramDiscussion.ts`, `next.config.js` | написано за `EXTENSIONS_RENDER`, тесты; в браузере проверено локально на production-сборке с моком backend; на стенде не проверено | ревью, проверка на стенде | Абрамов, Арсеньев |
| Включение для канала | backend | нет: `comments` не в `seomeow.extensions.available`, `PUT /api/v1/admin/extensions/comments` -> 404 | добавить `comments` в `SEOMEOW_EXTENSIONS_AVAILABLE` (переменная окружения, без кода) после решения по ПД | команда: решение и переменная |
| Список в HTML блога (шаг 2) | blogs | нет: `view: list` ничего не выводит | блог берёт `GET /api/comments/<slug>` у сервиса или свой источник, вывод в слоте и поля `BlogPosting` в `lib/seo.tsx` | blogs (задача C4) |
| Продуктовый источник | crawl-bot | нет | MTProto (задача C1): `channelFull.linked_chat_id`, `messageReplies` у поста, `messages.getReplies` - история, удаления, точный тип автора | crawl-bot |
| Кнопка «Обсудить в Telegram» | blogs `layouts/PostLayout.tsx` | работает у всех блогов, от расширения не зависит | ничего | - |
| Каталог | seomeow-open | beta, честные шаги, промпт ИИ-чата, этот документ | - | - |

## Что делает (продукт)

**Автору канала.** Обсуждение поста, которое сейчас видно только в Telegram, появляется и на странице поста в блоге. Блог выглядит живым, у поста больше текста по теме (вопросы читателей, ответы автора), а читатель с сайта видит, что в канале говорят, и переходит туда по кнопке «Обсудить в Telegram». Автор выбирает, как показывать имена (полностью, только имя, «Читатель»), скрывать ли ссылки, сколько комментариев показывать и нужна ли ручная модерация. Любой комментарий можно скрыть с сайта, не удаляя его в Telegram.

**Читателю.** Под постом в блоге видно обсуждение без Telegram и без входа куда-либо. Ответы на комментарии стоят под ними. Если комментариев больше, чем показано, внизу ссылка «Ещё N в Telegram».

**Поисковикам и ИИ-ассистентам.** Комментарии в HTML страницы (серверный рендер, не скрипт), с разметкой schema.org `Comment` в `BlogPosting` поста и `commentCount`. Ссылки из комментариев по умолчанию скрыты, а если автор их оставил, у них `rel="ugc nofollow"`.

Что расширение делать не будет: писать в Telegram (ответить с сайта нельзя, для этого есть кнопка «Обсудить в Telegram»), показывать username и id комментаторов, показывать медиа из комментариев (первая версия только текст), читать закрытые группы обсуждений.

## Целевая архитектура (продукт)

Целевая схема продукта (из новых стрелок сегодня есть только чтение обсуждения сервисом `extensions/comments`, но со страницы виджета, а не через crawl-bot):

```mermaid
flowchart LR
  owner["Автор: кабинет /dashboard/extensions"] -- "PUT /api/v1/admin/extensions/comments {enabled, settings}" --> inst[("backend: extension_installation")]
  sched["backend: CommentSyncScheduler"] -- "каналы с включённым comments, посты окна" --> inst
  sched -- "Pulsar seomeow/tg/post-comments-request" --> crawl["crawl-bot: PostCommentsHandler (MTProto)"]
  crawl -- "channels.getFullChannel: linked_chat_id" --> tg["Telegram"]
  crawl -- "messages.getMessages: replies.replies, replies.max_id" --> tg
  crawl -- "messages.getReplies (только изменившиеся посты)" --> tg
  crawl -- "Pulsar seomeow/tg/post-comments (снимок по посту)" --> imp["backend: CommentImportConsumer"]
  imp -- "upsert, удаление пропавших, правила спама" --> db[("backend: post_comment, post_comment_sync, post_comment_moderation")]
  blog["blogs: страница поста, слот post-bottom"] -- "GET /api/v1/extensions (по Host)" --> inst
  blog -- "GET /api/v1/posts/{slug}/comments (по Host)" --> api["backend: PublicCommentController"]
  api --> db
  owner -- "GET/PUT /api/v1/admin/posts/{slug}/comments, модерация" --> db
  reader["Читатель"] -- "HTML: раздел комментариев, BlogPosting.comment" --> blog
  reader -- "кнопка «Обсудить в Telegram»" --> tg
```

Поток данных:

1. **Включение.** Автор включает расширение в кабинете. backend пишет строку `comments` в `extension_installation` с настройками из манифеста. По умолчанию выключено (opt-in): id не попадает в `seomeow.extensions.default-on`.
2. **Планировщик.** `CommentSyncScheduler` в backend раз в минуту выбирает каналы с включённым `comments` и посты, которым пора сверку: моложе 7 дней - раз в 15 минут, 7-30 дней - раз в 6 часов, 30-180 дней - раз в сутки, старше 180 дней - не сверяются (сохранённое остаётся). Посты одного канала уходят одним запросом до 100 id. Выключенные каналы в выборку не попадают вообще, как у ai-alt (`ExtensionService.channelsOff`).
3. **Краулер.** crawl-bot принимает запрос, находит канал, читает `linked_chat_id` (нет группы - ответ `no_discussion`). Одним `messages.getMessages` берёт посты и у каждого `replies` (`comments: true`, `replies`, `max_id`). Если число ответов и `max_id` совпадают с присланными в запросе, пост помечается `unchanged` без лишних вызовов. Иначе `messages.getReplies(peer = канал, msg_id = пост)` страницами по 100, но не больше 500 комментариев на пост (столько же, сколько максимум настройки `max_per_post`). Ответ - полный снимок комментариев поста. Закрытую группу краулер не читает и в неё не вступает: ответ `private_discussion`.
4. **Импорт.** `CommentImportConsumer` записывает снимок: новые и изменённые комментарии обновляются по ключу `(channel_id, discussion_chat_id, tg_message_id)`, комментарии поста, которых нет в полном снимке, удаляются (удалены в Telegram). Правила спама считаются при импорте и пишутся в `spam_reason`. Сохраняются `replies_count` и `max_id` поста для следующего запроса.
5. **Чтение блогом.** Блог уже читает `GET /api/v1/extensions` по Host (флаг `EXTENSIONS_RENDER=1`). Если `comments` выключено или неизвестно, рендерер не вызывается и запроса комментариев нет. Если включено, страница поста запрашивает `GET /api/v1/posts/{slug}/comments`: backend отдаёт уже отфильтрованный список с именами в выбранном виде (фамилия, скрытая настройкой, из backend не уходит).
6. **Вывод.** Раздел «Обсуждение в Telegram» в слоте `post-bottom` над кнопкой, поля `commentCount` и `comment` в существующем `BlogPosting` (`lib/seo.tsx` `renderArticleJSONLD`). Страница кэшируется как сейчас (кэш данных в процессе и edge-кэш HTML), поэтому удаление после сверки видно на блоге, когда кэш обновится.
7. **Модерация.** Кабинет показывает все комментарии поста с причиной скрытия, кнопки «Показать» и «Скрыть». Решение хранится отдельно от комментариев и переживает выключение.

**Почему краулер, а не бот в группе.** Второй путь - добавить бота SeoMeow (post-bot, Bot API) администратором в группу обсуждений и принимать сообщения живьём. Плюс - новые комментарии сразу. Минусы, из-за которых он не первый: Bot API не присылает удаления (удалённый в Telegram комментарий остался бы на сайте), не даёт историю (старые обсуждения не появятся), и автору нужно вручную добавлять бота в каждую группу. MTProto-краулер закрывает все три пункта. Бот в группе можно добавить позже как ускоритель для свежих постов.

## Модель данных

Новые таблицы backend (Liquibase, отдельный модуль). Ни одной из них сегодня нет.

```sql
-- Кэш комментариев из Telegram. Источник правды - Telegram: таблицу можно очистить и прочитать заново.
create table post_comment (
  id                      uuid primary key,
  channel_id              uuid not null,
  post_id                 uuid not null references post(id) on delete cascade,
  discussion_chat_id      bigint not null,      -- id группы обсуждений
  tg_message_id           int not null,         -- id комментария в группе
  reply_to_tg_message_id  int,                  -- ответ на другой комментарий; null - ответ на пост
  author_kind             text not null,        -- user | channel_author | group_admin | other_chat
  author_key              text not null,        -- HMAC-SHA256(id отправителя, секрет сервиса): повторы и блокировка без хранения id
  author_first_name       text,                 -- для user; для channel_author и group_admin не нужно
  author_last_name        text,
  text                    text not null,        -- только текст; комментарий без текста не сохраняется
  entities                jsonb not null default '[]',
  created_at              timestamptz not null,
  edited_at               timestamptz,
  spam_reason             text,                 -- null | too_short | invite_link | repeated | too_many_links
  synced_at               timestamptz not null,
  unique (channel_id, discussion_chat_id, tg_message_id)
);

-- Решения владельца. Переживают выключение и очистку кэша; удаляются только «Удалить данные расширения».
create table post_comment_moderation (
  channel_id          uuid not null,
  discussion_chat_id  bigint not null,
  tg_message_id       int not null,
  state               text not null,            -- approved | hidden
  decided_by          uuid not null,            -- пользователь кабинета
  decided_at          timestamptz not null,
  primary key (channel_id, discussion_chat_id, tg_message_id)
);

-- Состояние сверки поста.
create table post_comment_sync (
  post_id         uuid primary key references post(id) on delete cascade,
  replies_count   int not null default 0,
  max_id          int not null default 0,
  status          text not null,                -- ok | unchanged | no_discussion | private_discussion | error
  last_synced_at  timestamptz,
  next_sync_at    timestamptz not null
);
```

Настройки - в `extension_installation.settings` по схеме манифеста (раздел «Манифест»). Отдельного поля `enabled` в настройках нет: переключатель - сама строка установки.

Как выбирается `author_kind`: `from_id` - пользователь (`user`); `from_id` или `sender_chat` равен самому каналу - автор ответил от имени канала (`channel_author`, на сайте название канала и метка «Автор»); `sender_chat` равен группе - анонимный администратор (`group_admin`, «Администратор»); иной канал - `other_chat` (название того канала, правила спама как у пользователя).

## API и события

### Очереди Pulsar (между backend и crawl-bot)

Запрос `persistent://seomeow/tg/post-comments-request` (с DLQ `...-request-dlq`, как у `channel-history-request`):

```json
{
  "id": "4f1c...-uuid запроса",
  "channel": "alexandr_palchikov",
  "posts": [
    { "tg_post_id": 1234, "known_replies": 12, "known_max_id": 8812 },
    { "tg_post_id": 1230, "known_replies": 0, "known_max_id": 0 }
  ],
  "max_per_post": 500
}
```

Ответ `persistent://seomeow/tg/post-comments`, по сообщению на пост (большие снимки не упираются в лимит сообщения):

```json
{
  "id": "4f1c...-uuid запроса",
  "channel": "alexandr_palchikov",
  "tg_post_id": 1234,
  "result": "ok",
  "discussion_chat_id": 1987654321,
  "replies": 14,
  "max_id": 8840,
  "complete": true,
  "comments": [
    {
      "tg_message_id": 8813,
      "reply_to_tg_message_id": null,
      "date": "2026-11-30T10:12:00Z",
      "edit_date": null,
      "author": { "kind": "user", "key": "hmac:9c0e...", "first_name": "Ирина", "last_name": "К." },
      "text": "Спасибо, а как это работает для закрытых каналов?",
      "entities": []
    }
  ]
}
```

`result`: `ok`, `unchanged` (без `comments`), `no_discussion`, `private_discussion`, `channel_not_found`, `error`. `complete: false` - упёрлись в `max_per_post`: тогда backend не удаляет комментарии старше самого раннего в снимке. HMAC от id отправителя считает crawl-bot (секрет общий с backend), чтобы id пользователей Telegram не попадали ни в очередь, ни в базу.

### Публичный API (читает блог)

`GET /api/v1/posts/{slug}/comments`, канал по Host, как остальные публичные эндпоинты:

- расширение выключено, не включалось или фича выключена - `404 {"code": "extension-off"}`, тело без комментариев;
- включено - `200`:

```json
{
  "discussUrl": "https://t.me/alexandr_palchikov/1234",
  "shown": 2,
  "total": 14,
  "comments": [
    {
      "id": "8813",
      "author": { "name": "Ирина", "role": "reader" },
      "date": "2026-11-30T10:12:00Z",
      "html": "Спасибо, а как это работает для закрытых каналов?",
      "replies": [
        { "id": "8815", "author": { "name": "Канал автора", "role": "author" }, "date": "2026-11-30T10:20:00Z", "html": "Закрытые пока не поддерживаются." }
      ]
    }
  ]
}
```

`html` собирает backend из `text` и `entities` по белому списку (раздел «Безопасность»), имена уже приведены к настройке `show_names`, скрытые и не одобренные комментарии в ответ не попадают. `Cache-Control: public, max-age=60`.

### API кабинета (только владелец канала текущего хоста)

- `GET /api/v1/admin/posts/{slug}/comments?state=all|visible|hidden|pending` - все комментарии поста с полным именем, `spam_reason` и решением.
- `PUT /api/v1/admin/post-comments/{discussion_chat_id}/{tg_message_id}/moderation` с телом `{"state": "approved" | "hidden" | null}` (`null` - снять решение). Чужой канал - 403, без токена - 401, расширение выключено - 409.
- `GET /api/v1/admin/extensions/comments/status` - `{ "discussion": "linked" | "none" | "private", "lastSyncAt": "…" }` для карточки.

### События

Публичных событий в первой версии нет. В схеме манифеста события `post.changed`, `channel.updated`, `member.joined`; событие о новом комментарии (например, `comment.created` для вебхуков второй волны) появится отдельным PR в схему, если будет нужно стороннему расширению.

## Правила вывода (настройки -> HTML)

| Настройка | Значение | Что на сайте |
|---|---|---|
| `show_names` | `full` | «Имя Фамилия», как в Telegram |
| | `first_name` (по умолчанию) | только имя |
| | `anonymous` | «Читатель» у всех читателей; автор канала и администратор - всё равно «Автор» и «Администратор» |
| `min_length` | 0-500, по умолчанию 10 | комментарий короче (символы после обрезки пробелов) не показывается, `spam_reason = too_short` |
| `hide_links` | `true` (по умолчанию) | ссылка заменяется текстом «[ссылка]» |
| | `false` | `<a href rel="ugc nofollow noopener" target="_blank">`, только `http`, `https`; остальное - текстом |
| `moderation` | `auto_spam_filter` (по умолчанию) | виден сразу, кроме сработавших правил и скрытых владельцем |
| | `manual` | виден только одобренный владельцем |
| `max_per_post` | 1-500, по умолчанию 50 | первые N по времени, внизу «Ещё M в Telegram» со ссылкой на пост |
| `show_avatars` | `true` (по умолчанию) | фото профиля из Telegram рядом с именем, копия у сервиса (`/avatars/<хеш>`); нет фото или не загрузилось - буква имени |
| | `false` | только буква имени; при `show_names: anonymous` фото нет в любом случае |

Правила спама первой версии (без ИИ): ссылка-приглашение (`t.me/+…`, `t.me/joinchat/…`, `telegram.me/+…`); один и тот же нормализованный текст от одного `author_key` три раза и больше в канале за сутки; три ссылки и больше в одном комментарии; короче `min_length`. Владелец может показать любой скрытый правилом комментарий.

Ветки: ответ на комментарий стоит под ним (один уровень вложенности); ответ на ответ поднимается на этот же уровень с пометкой «в ответ на Имя».

Разметка (дополняет существующий `BlogPosting`, ничего не заменяет):

```json
{
  "@type": "BlogPosting",
  "@id": "https://alexandr-palchikov.seomeow.com/post/1234-slug#article",
  "discussionUrl": "https://t.me/alexandr_palchikov/1234",
  "commentCount": 2,
  "comment": [
    {
      "@type": "Comment",
      "@id": "https://alexandr-palchikov.seomeow.com/post/1234-slug#comment-8813",
      "url": "https://alexandr-palchikov.seomeow.com/post/1234-slug#comment-8813",
      "author": { "@type": "Person", "name": "Ирина" },
      "datePublished": "2026-11-30T10:12:00Z",
      "text": "Спасибо, а как это работает для закрытых каналов?",
      "comment": [
        { "@type": "Comment", "author": { "@type": "Person", "name": "Канал автора" }, "datePublished": "2026-11-30T10:20:00Z", "text": "Закрытые пока не поддерживаются." }
      ]
    }
  ]
}
```

`commentCount` - число показанных на странице комментариев, а не число в Telegram: разметка должна совпадать с видимым текстом. `DiscussionForumPosting` не используется (правила Google для discussion forum, раздел «Invalid use cases»).

## Состояния интерфейса

Блог, страница поста:

| Состояние | Что видит читатель | Разметка |
|---|---|---|
| Расширение выключено, не включалось, фича выключена | как сегодня: кнопка «Обсудить в Telegram», раздела нет, запроса комментариев нет | `BlogPosting` без `comment`, `commentCount` |
| Включено, группы обсуждений нет или она закрытая | как сегодня | как сегодня |
| Включено, 0 видимых комментариев (нет, все скрыты, ручная модерация без одобренных) | как сегодня, без пустого блока «будьте первым» | как сегодня |
| Включено, есть комментарии | «Обсуждение в Telegram · N», список, «Ещё M в Telegram» при обрезке, ниже кнопка | `commentCount`, `comment`, `discussionUrl` |
| API комментариев не ответил или ответил ошибкой | как сегодня; ошибка в логах, страница не ломается и не ждёт дольше 2 секунд | как сегодня |

Кабинет, карточка «Комментарии на сайте»:

| Состояние | Что видит автор |
|---|---|
| Сегодня (beta, для разработчиков) | раздел «Скоро», метки «Бета» и «Для разработчиков», описание, строка «В кабинете появится после запуска командой SeoMeow», без переключателя |
| Доступно, выключено | переключатель и одна строка, что делает расширение |
| Включено | форма из пяти настроек, строка состояния: «Группа обсуждений привязана, последняя сверка 12:40» / «К каналу не привязана группа обсуждений: настройки канала в Telegram, «Обсуждение»» / «Группа обсуждений закрытая: комментарии из неё не показываются», ссылка «Модерация» |
| Модерация | список комментариев с фильтром (все, видны, скрыты, ждут одобрения), причина скрытия, кнопки «Показать», «Скрыть» |
| Настройки | «Удалить данные расширения» с подтверждением |

Бот: строка «Комментарии на сайте» в `/extensions`, когда расширение включено (общий механизм post-bot#36, кода не нужно).

## Где живёт код

| Что | Репозиторий | Доступ | Что можно контрибьютору |
|---|---|---|---|
| Манифест | `registry/extensions/comments/extension.yaml` | открытый | описание, настройки, `contributors` с первым PR |
| Страница каталога, «Как подключить», блок разработчика | `site/src/guides.ts` (запись `comments`), `site/src/render.ts` | открытый | тексты, превью комментария (задача 5) |
| Промпт «Настроить через свой ИИ-чат» | `site/src/devprompt.ts` `commentsSetupPrompt` | открытый | да |
| MCP: `get_extension_setup`, `draft_extension_settings` | `packages/mcp/src/setup.ts`, `server.ts` | открытый | да |
| Рабочий минимум: чтение, правила, HTML, разметка, сервис | `extensions/comments/` (свой `package.json`, README, `.env.example`, тесты) | открытый | да, задачи ниже |
| Этот документ | `docs/extensions/comments.md` | открытый | да |
| Краулер | seo-meow/crawl-bot: `services/crawler/src/task/` (новый `comments.rs`), `crates/client-pulsar/src/` (новые топики), `crates/tg-bot/src/lib.rs` (`get_replies`, `linked_chat`) | приватный | нет, только команда |
| Хранение, правила, API | seo-meow/backend: новый модуль `modules/comment`, `modules/extension/service` | приватный | нет |
| Вывод в блоге, кабинет | seo-meow/blogs: `lib/extensions/render/comments.ts` и `telegramDiscussion.ts` (виджет, blogs#63), `lib/seo.tsx`, `components/cms/extensions/ExtensionsOverview.tsx` | приватный | нет |
| Бот | seo-meow/post-bot | приватный | не нужен |

## Манифест

Файл: `registry/extensions/comments/extension.yaml`.

| Поле | Значение | Почему |
|---|---|---|
| `kind` | `builtin` | виджет выводит сам блог; сервис `extensions/comments` - часть открытого репозитория, не сторонний |
| `status` | `beta` | сервис работает на живых блогах и покрыт тестами, рендерер блога ждёт ревью; `stable` - после C1 (MTProto) и решения по ПД |
| `scopes` | `posts:read`, `channel:read` | для стороннего чтения хватает: список комментариев - публичный эндпоинт поста, как сами посты |
| `events` | нет | см. «События» |
| `contributors` | `AleksandrPalchikov` | по коммитам в `extensions/comments` |
| `settings.view` | `telegram_widget` (по умолчанию), `list` | виджет работает без сервиса; список - в HTML страницы и с разметкой |
| `settings.show_names` | `full`, `first_name` (по умолчанию), `anonymous` | приватность комментаторов (только для `list`) |
| `settings.min_length` | 0-500, по умолчанию 10 | шум вроде «+» |
| `settings.hide_links` | по умолчанию `true` | спам и SEO-спам через комментарии |
| `settings.moderation` | `auto_spam_filter` (по умолчанию), `manual` | |
| `settings.max_per_post` | 1-500, по умолчанию 50 | размер страницы; 500 - и предел краулера на пост |

Поля `enabled` в настройках нет (до 01.12.2026 было, убрано): включение - строка установки в backend, второй переключатель в форме путал бы.

## Включение, выключение, повторное включение

Правило всех расширений SeoMeow: выключение не удаляет настроек, полное удаление - отдельная кнопка. Для `comments` добавляется срок хранения чужих персональных данных.

1. **Включение.** Строка `comments` с настройками по умолчанию. Планировщик берёт посты канала с ближайшей минуты: сначала свежие (до 7 дней), за сутки - все до 180 дней.
2. **Выключение.** Сразу: планировщик не берёт канал, публичный API отвечает 404, блог не выводит раздел и не добавляет поля разметки (после обновления кэша страницы). Кэш комментариев `post_comment` и `post_comment_sync` канала очищается через 30 дней задачей очистки. Настройки и решения модерации (`post_comment_moderation`) остаются.
3. **Повторное включение.** Настройки и решения модерации действуют сразу. Если прошло меньше 30 дней, комментарии видны сразу из кэша и сверяются по обычному расписанию. Если больше, они читаются из Telegram заново: свежие посты за минуты, старые за сутки. Ничего не теряется, кроме удалённого в Telegram.
4. **«Удалить данные расширения».** Удаляет строку установки (настройки), `post_comment`, `post_comment_sync`, `post_comment_moderation` канала. Расширение выключено.
5. **Следа на блоге при выключении нет:** ни раздела, ни `comment`/`commentCount` в разметке, ни запроса к API комментариев. Кнопка «Обсудить в Telegram» остаётся, она не часть расширения.

## Как сделать свою версию

```bash
npx create-seomeow-extension my-comments --from comments --github ваш-логин
```

Что получится (проверено 01.12.2026 на этой ветке, генератор из рабочей копии): папка `my-comments` с `extension.yaml`, где `forked_from: comments`, `kind: service`, права `posts:read`, `channel:read`, `webhooks`, событие `post.changed`, `status: planned`, настройки скопированы из встроенного (`show_names`, `min_length`, `hide_links`, `moderation`, `max_per_post`), и сервис на Node (`src/server.js`) с проверкой подписи вебхуков; `npm test` проходит (6 из 6, SDK из рабочей копии: `npm install ../seomeow-open/packages/sdk`, пока он не опубликован в npm). Описание копируется из встроенного вместе с «В разработке: кода пока нет…» - перепишите под свою версию.

Своя версия - отдельный сервис, ядро SeoMeow чужой код не исполняет. Реалистичный путь: свой бот администратором в группе обсуждений (Bot API) собирает комментарии, ваш сервис хранит их и показывает на вашем сайте (например, рядом с лентой `embed`). Повторяйте правила встроенного: только по включению владельцем, имена в выбранном виде, без id и username, `rel="ugc nofollow"`, удалённое в Telegram убирается. Эталонные функции SDK (задачи 1-4) дадут одинаковое поведение у встроенного и у форков.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт со ссылкой на этот документ.

## Как проверить локально

Открытая часть (Node 20.19 или новее):

```bash
npm install
npx vitest run site packages/mcp registry   # страница comments («Скоро», шаги, превью настроек), промпт ИИ-чата, этот документ, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/#/ext/comments, документ: http://127.0.0.1:8787/site/dist/docs/extension-comments.html
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Моки для задач SDK: снимок `messages.getReplies` в JSON (`packages/sdk/test/fixtures/comments.json`, будет в задаче 1) с вымышленными именами. Настоящие комментарии и имена людей в тесты и фикстуры не класть.

Закрытые части (для команды, после сборки):

```bash
# crawl-bot (Rust, Docker): обработчик на заглушке Telegram (ответы getMessages/getReplies из фикстур), без сети
cargo fmt --all -- --check && cargo clippy --workspace && cargo test --all
# backend (Testcontainers через colima): импорт снимка, удаление пропавших, правила, API, очистка через 30 дней, 404 при выключенном
./gradlew :comment:test && ./gradlew :extension-service:test
# blogs (Node 22): рендерер на моке API, разметка, «следа нет» при выключенном, карточка
yarn test   # tests/commentsExtension.test.ts
```

## Приёмочные тесты

Расширение переходит в `beta`, когда каждый пункт закреплён автоматическим тестом в указанном репозитории.

| # | Дано | Когда | Тогда | Где |
|---|---|---|---|---|
| A1 | канал с публичной группой, у поста 3 комментария | запрос сверки | ответ `ok`, 3 комментария, `complete: true`, id отправителей только как `hmac:` | crawl-bot |
| A2 | у поста не изменились `replies` и `max_id` | запрос с известными значениями | `unchanged`, `getReplies` не вызывался | crawl-bot |
| A3 | у канала нет группы / группа закрытая / канала нет | запрос | `no_discussion` / `private_discussion` без вступления в группу / `channel_not_found` | crawl-bot |
| A4 | FLOOD_WAIT от Telegram | запрос | ожидание и повтор, сообщение не теряется (nack, DLQ после лимита) | crawl-bot |
| B1 | в базе 3 комментария, в полном снимке 2 | импорт | третий удалён | backend |
| B2 | снимок `complete: false` | импорт | не удаляются комментарии старше самого раннего в снимке | backend |
| B3 | комментарий с `t.me/+abc`, с тремя ссылками, «+», повтор третий раз за сутки | импорт | `spam_reason` = `invite_link`, `too_many_links`, `too_short`, `repeated` | backend |
| B4 | `show_names` = `first_name` | публичный API | в ответе нет фамилии ни в одном поле | backend |
| B5 | `moderation` = `manual` | публичный API | только одобренные | backend |
| B6 | расширение выключено | публичный API | 404 `extension-off`; планировщик не шлёт запросов по каналу | backend |
| B7 | выключено 31 день назад | задача очистки | `post_comment` и `post_comment_sync` канала пусты, настройки и модерация на месте | backend |
| B8 | выключили, включили через 5 дней | список и API | те же настройки, те же решения модерации, комментарии из кэша | backend |
| B9 | «Удалить данные расширения» | API | всё по каналу удалено, расширение выключено | backend |
| B10 | чужой канал или без токена | API модерации | 403 / 401 | backend |
| C1 | включено, 2 комментария | страница поста | раздел «Обсуждение в Telegram · 2» в HTML без JavaScript, `BlogPosting.commentCount = 2`, `comment` из двух `Comment` | blogs |
| C2 | выключено | страница поста | нет раздела, нет `comment`/`commentCount`, нет запроса к API комментариев; кнопка «Обсудить в Telegram» на месте | blogs |
| C3 | API отвечает 500 или дольше 2 секунд | страница поста | страница как при выключенном | blogs |
| C4 | текст комментария `<script>alert(1)</script>` и `</script>` | страница | выведено текстом, JSON-LD не разорван | blogs, SDK |
| C5 | `hide_links` = `false` | страница | ссылки только `http(s)` с `rel="ugc nofollow noopener"` | blogs, SDK |
| C6 | канал X и канал Y | страницы постов на `x.seomeow.com` и `y.seomeow.com` | у каждого только свои комментарии (канал по Host) | blogs, backend |
| D1 | карточка: группа не привязана | кабинет | строка «К каналу не привязана группа обсуждений…» | blogs |
| D2 | бот | `/extensions` при включённом | строка «Комментарии на сайте» | post-bot (уже есть механизм) |

## Безопасность

- **Чужой текст на странице блога.** Комментарий пишет кто угодно. HTML собирается только из `text` и `entities` по белому списку: жирный, курсив, подчёркнутый, зачёркнутый, код, блок кода, цитата, ссылка (по `hide_links`); спойлер и кастомные эмодзи - обычным текстом; всё остальное экранируется. В JSON-LD текст кладётся строкой, `<` экранируется как `<`, чтобы `</script>` не закрыл тег (тест C4).
- **Ссылки.** По умолчанию скрыты. Если показаны: только `http`, `https`, `rel="ugc nofollow noopener"`, `target="_blank"`. `javascript:`, `data:`, `tg:` и прочее - текстом.
- **SEO-спам.** Комментарии на блоге с хорошей видимостью привлекут спамеров. Защита: скрытые ссылки по умолчанию, правила спама, ручная модерация для желающих, комментарий на блоге не появится быстрее, чем через сверку и обновление кэша страницы.
- **Персональные данные.** Публикуются отображаемое имя в выбранном виде и, если не выключено, фото профиля (копия у сервиса). id, username и номера не хранятся и не уходят из backend; повторы и блокировка - по HMAC от id. Удалённое в Telegram удаляется при следующей сверке. Кэш чистится через 30 дней после выключения.
- **Закрытые группы.** Краулер не вступает в группы и не читает закрытые: аккаунт краулера не должен становиться способом читать закрытое.
- **Аккаунт краулера.** Тот же аккаунт MTProto, что импортирует историю каналов. Нагрузку ограничивает расписание и пропуск неизменившихся постов; FLOOD_WAIT соблюдается; файл сессии - секрет.
- **Хост.** Канал определяется по Host, как у остальных публичных эндпоинтов: подставной заголовок не даёт читать комментарии чужого канала через чужой домен (тест C6).

Уязвимость - по [правилам безопасности](../../SECURITY.md), не в открытом issue.

## Риски и открытые вопросы

1. **Персональные данные комментаторов.** Имя комментатора видно участникам группы в Telegram, а на сайте его увидит любой и поисковики. Нужен ответ команды до запуска: достаточно ли включения владельцем канала и настройки имён, нужна ли строка в политике конфиденциальности блога, не сделать ли `anonymous` значением по умолчанию. Без ответа статус `beta` не ставится.
2. **Разметка.** В описании каталога до 01.12.2026 стояло `DiscussionForumPosting`; правила Google это прямо запрещают для блогов. Используется `Comment` внутри `BlogPosting`. Будут ли комментарии влиять на выдачу, не проверено: это гипотеза, а не обещание.
3. **Переменная окружения раньше блога.** Если добавить `comments` в `SEOMEOW_EXTENSIONS_AVAILABLE` до выкладки blogs#63 с `EXTENSIONS_RENDER=1`, кабинет покажет рабочий переключатель (он доверяет списку backend), а на блоге ничего не появится. Порядок: решение по ПД, blogs с флагом, затем переменная.
4. **Нагрузка на аккаунт краулера.** Число вызовов на канал: `getMessages` на 100 постов плюс `getReplies` только по изменившимся. Бюджет вызовов в минуту на аккаунт нужно задать до запуска.
5. **Задержка удаления.** Удалённый в Telegram комментарий виден на сайте до сверки (до 15 минут для свежих постов, до суток для старых) и пересборки страницы.
6. **Число комментариев.** На сайте меньше, чем в Telegram (фильтры, модерация, только текст, предел 500). Подпись «Ещё M в Telegram» объясняет разницу.

## Дорожная карта

1. Сегодня (beta): сервис `extensions/comments` и виджет в блоге за флагом, PR ждут ревью.
2. Решение команды по персональным данным комментаторов (риск 1); после него - `comments` в `SEOMEOW_EXTENSIONS_AVAILABLE` на тестовом канале, виджет под постами.
3. Шаг 2 в блоге: список в HTML и `BlogPosting.comment` (блог читает сервис или свой источник).
4. C1 crawl-bot (MTProto) как продуктовый источник вместо страницы виджета, затем C2-C3 (хранение и модерация в backend), если сервис не станет постоянным слоем.
5. Бот в группе обсуждений как ускоритель для свежих постов; медиа в комментариях; событие для вебхуков второй волны.

### Декомпозиция для команды (закрытые репозитории)

| # | Репозиторий | Что | Флаг | Готово, когда |
|---|---|---|---|---|
| C1 | crawl-bot | топики `post-comments-request`/`post-comments`, `PostCommentsHandler`, `Bot::linked_chat`, `Bot::get_replies`, HMAC отправителя | обработчик запускается только с секцией `[comments]` в конфиге | тесты A1-A4 на заглушке Telegram |
| C2 | backend | модуль `comment`: таблицы, `CommentImportConsumer`, `CommentSyncScheduler`, `GET /api/v1/posts/{slug}/comments`, очистка через 30 дней, удаление по «Удалить данные» | `seomeow.comments.enabled=false` + id не в `available` | тесты B1-B9 |
| C3 | backend | API модерации и статуса для кабинета | тот же | тест B10 и модерация в B5 |
| C4 | blogs | рендерер `comments` в `post-bottom`, поля `BlogPosting`, карточка с настройками и состоянием, страница модерации | `EXTENSIONS_RENDER=1`, `NEXT_PUBLIC_EXTENSIONS_API=1` | тесты C1-C6, D1 |
| C5 | seomeow-open | статус `beta`, шаги «Как подключить» по факту, промпт ИИ-чата, этот документ, сервис `extensions/comments` | - | сделано 2026-12-01 |

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, в `extensions/comments`, без доступа к закрытым частям. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`. В тестах и фикстурах только вымышленные имена (настоящие страницы Telegram в репозиторий не кладутся).

1. **Все комментарии, а не последние 100.**
   Готово, когда: `telegramEmbedSource` догружает следующие страницы обсуждения (на странице есть `js-messages_more` с `data-after`), пока не наберёт `max_per_post`, с паузой между запросами; тест на фикстуре из двух страниц и на остановку по лимиту.
2. **Медиа в комментариях.**
   Готово, когда: комментарий с фото показывается как текст подписи и метка «фото» (без загрузки картинки с CDN Telegram), стикер - меткой «стикер»; `skippedNonText` считает только то, что действительно не показано; тесты на фикстурах.
3. **Тёмная тема виджета.**
   Готово, когда: `renderTelegramWidget` и демо-страница принимают `dark` и `colorful`, сервис берёт тему из запроса (`?theme=dark`), тест на атрибуты.
4. **Автор и администраторы точнее.**
   Готово, когда: ответ от имени группы обсуждений, чьё название не содержит название канала, можно отметить как авторский через настройку сервиса (список названий), а анонимный администратор группы показывается как «Администратор»; тесты на фикстурах.
5. **Источник MTProto (вместе с командой crawl-bot).**
   Готово, когда: `mtprotoSource` вызывает эндпоинт crawl-bot по `SEOMEOW_COMMENTS_CRAWL_BOT_URL` с контрактом из раздела «Очереди Pulsar» (снимок комментариев поста) и превращает ответ в `Thread`; тест с моком эндпоинта; сам эндпоинт в crawl-bot - задача C1 команды.
6. **Английская версия этого документа.**
   Готово, когда: есть `docs/extensions/comments.en.md` с теми же разделами, ссылка на неё в начале русской версии, тест «each doc has the summary block…» проходит для обоих файлов.
