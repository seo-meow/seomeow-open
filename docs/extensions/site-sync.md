# Расширение `site-sync`: посты целиком на сайте владельца канала

> **Что:** документация расширения `site-sync` для разработчика и его ИИ-агента: что работает сегодня и как это запустить, как устроен рабочий минимум, что осталось до продукта (целевая архитектура, модель данных, приёмочные тесты) и какие задачи можно взять в открытом репозитории.
> **Дата:** 2026-12-01. Статус: beta. Работает и проверено на настоящем канале: сервис `extensions/site-sync` в этом репозитории (без ключа: публичный API блога через `@seomeow/sdk`, подписанный вебхук на сайт владельца, повторы, журнал доставок, подтверждение домена) и приёмники для сайта: Node без зависимостей, Express, Next.js и плагин WordPress (все четыре проверены вживую: Next.js 15 после `next build`, Express 5, WordPress 6 в Docker). Ни в одном блоге SeoMeow не включено: backend не отправляет вебхуки сам и не знает id `site-sync`, блог не ставит canonical и 301 на сайт владельца.
> **Главное:** сегодня доставку запускает разработчик сайта у себя: сервис опрашивает открытый API канала и отправляет каждый новый или изменённый пост целиком на `webhook_url` с подписью HMAC (как `verifyWebhookSignature` в SDK). По умолчанию режим `keep`: canonical и редирект включаются для поста, только когда домен подтверждён и страница поста на сайте ответила 200; сервис уже считает этот план (`npm run cli -- plan`), применяет его блог - следующий шаг в закрытом репозитории. IndexNow SeoMeow не может отправлять адреса чужого домена (протокол требует файл ключа на том же хосте), а у Tilda нет API для создания страниц, поэтому она не в списке целей.

## Что работает сегодня

Проверено 2026-12-01 на блоге `alexandr-palchikov.seomeow.com` (5 последних постов) и на вымышленном блоге из фикстур. Ключ не нужен: посты читаются из открытого API, вебхук подписывается своим секретом, который сервис создаёт при первом включении.

Запуск (Node 20+, из корня репозитория после `npm install`):

```bash
cd extensions/site-sync
npm run status                          # выключено по умолчанию, настройки по умолчанию, секрета нет
npm run sync                            # выключено: "the site-sync extension is off", ничего не запрашивается (код 3)
npm run enable                          # включить: создаёт секрет подписи; настройки и доставленные посты сохраняются при выключении
npm run demo -- --posts 5               # весь путь на живом блоге с локальным приёмником, шаги ниже
npm run demo -- --source fixture        # то же без сети: вымышленный блог demo-site.seomeow.com, наружу не уходит ни один запрос
#   -> out/demo-report.json, out/payload-sample.json, out/deliveries.jsonl, out/receiver.log,
#      out/indexing-plan.json, out/site/blog/index.html (страницы, которые сохранил приёмник)

# На своём сайте:
npm run cli -- set webhook_url https://example.com/api/seomeow   # адрес приёмника, только https
npm run cli -- set post_url_pattern "https://example.com/blog/{slug}"
npm run cli -- secret --show            # секрет для SEOMEOW_SITE_SYNC_SECRET приёмника (без --show - только отпечаток)
npm run sync -- --limit 10              # один проход: новые и изменённые посты -> вебхук
npm run sync -- --full                  # все страницы списка; пропавший из блога пост -> unpublished
npm run watch -- --interval 300         # опрос каждые 5 минут
npm run cli -- deliveries               # журнал: попытка, итог, HTTP-код, адрес страницы
npm run cli -- set site_url https://example.com
npm run cli -- verify token             # TXT-запись _seomeow-verify.<домен> и мета-тег для главной
npm run cli -- verify check --method dns_txt
npm run cli -- plan                     # что блог сделает с каждым постом при canonical_to_site / redirect_to_site
npm run disable                         # выключить: ничего не запрашивается и не отправляется
```

Что видит человек после `npm run demo -- --posts 5` (живой прогон 2026-12-01, `mvp/site-sync/live/demo-report.json`):

1. Первый опрос: 5 постов отправлены на локальный приёмник, первый со второй попытки (приёмник нарочно ответил 503 один раз).
2. Второй опрос: ничего не отправлено, все 5 без изменений.
3. Правка: заголовок одного поста изменён только в этом прогоне (блог не трогается) - ушло одно событие `edited`, приёмник перезаписал страницу.
4. То же событие ещё раз (потерянный ответ): приёмник ответил `{"duplicate": true}` и ничего не сохранил повторно.
5. Подпись чужим секретом: 401 `signature_mismatch`.
6. Выключено: опрос отклонён, запросов нет. 7. Включено снова: адрес вебхука, секрет и доставленные посты на месте, повторной отправки нет.
8-10. `canonical_to_site`: до подтверждения домена у всех постов `keep`; после мета-тега на главной локального сайта - `canonical_to_site` для каждого поста, чья страница ответила 200.

В `out/site/blog/` - страницы постов с заголовком, текстом, картинками (абсолютные адреса CDN блога), тегами и ссылкой «Original on SeoMeow».

Next.js и Express вживую (2026-12-01, живой блог, по 5 постов): `route.ts` и `page.tsx` скопированы в пустое приложение Next.js 15.5 без правок, `next build && next start`; сервис доставил 5 постов, каждая страница `/blog/<slug>` ответила 200 с заголовком и текстом поста, повторный опрос ничего не отправил, `unpublished` убрал страницу (404), чужой секрет - 401. `node server.mjs` на Express 5: те же 5 постов в `content/seomeow/`, повтор события - `duplicate`, адрес страницы из `SITE_URL`. Подписанные события со slug `.`, `..`, `../x` оба отклонили с 400. Журналы и скриншот - `mvp/site-sync/live-next-express/`.

WordPress (настоящий WordPress 6 на PHP 8.3 и MariaDB 11 в Docker, `npm run test:wordpress`, 2026-12-01; работает и из клона вне `$HOME`: colima и Docker Desktop монтируют только `$HOME`, поэтому скрипт тогда копирует плагин в `~/.cache/seomeow-site-sync-wp`): плагин активирован, `php -l` без ошибок; сервис доставил 3 поста вымышленного блога, их страницы ответили 200 с текстом поста; повторный опрос ничего не отправил; правка обновила ту же запись, удалённый из блога пост ушёл в корзину (его адрес отвечает 404), новый создан; повтор события - `duplicate`, чужой секрет и запрос без подписи на `/wp-json/seomeow/v1/webhook` - 401; `publish_mode: draft` создаёт черновик без адреса страницы; подписанные события со slug `.`, `..`, `../x` - 400. Журнал - `mvp/site-sync/wordpress/`.

Тесты: `npx vitest run extensions/site-sync` (33 сценария: ключи и значения по умолчанию совпадают с манифестом; только https и запрет http кроме локального приёмника; выключено по умолчанию и без единого запроса; выключение и повторное включение с теми же настройками, секретом и доставленными постами; сброс; доставка с подписью и сохранением; повторный опрос без отправки; правка, касание без изменений, удаление и новый пост в `--full`; дубль события; черновик; повторы при 503 с тем же id события; окончательный 4xx без повторов и повтор при следующем опросе; сетевые ошибки; нет `webhook_url`; доставка `api_pull`; 402 от блога; нет секрета; защита от SSRF; проверка подписи в приёмниках Node, Next.js и Express; HTML из дерева с экранированием; подтверждение TXT и мета-тегом; план индексации и отзыв подтверждения; CLI; slug `.`, `..`, пути и `a..b` отклоняются приёмниками Node, Next.js и Express и не отправляются сервисом, даже если их вернул API блога; пост, ответивший чужим slug, не отправляется; сохранённый http-адрес без `SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1` назван в ошибке и в `status`; `watch --interval 5` предупреждает и берёт 30 с).

Сообщения CLI, на которых раньше спотыкались: если `webhook_url` вида `http://127.0.0.1` сохранён с `SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1`, а запуск идёт без этой переменной, `sync`, `watch` и `status` пишут, что адрес сохранён, но не используется, и почему (раньше было «webhook_url is not set»). `watch --interval` меньше 30 секунд печатает предупреждение и опрашивает раз в 30 секунд.

## Архитектура рабочего минимума

```mermaid
flowchart LR
  svc["extensions/site-sync (Node): npm run sync / watch"] -- "GET /api/v1/posts, /api/v1/posts/{slug} (@seomeow/sdk)" --> api["Публичный API блога <канал>.seomeow.com"]
  svc -- "POST webhook_url, X-SeoMeow-Signature, Idempotency-Key" --> rcv["Приёмник на сайте: receiver.mjs, Express, Next.js, плагин WordPress"]
  rcv -- "{\"url\": адрес страницы}" --> svc
  svc -- "TXT _seomeow-verify.<домен> / GET https://<домен>/ (мета-тег)" --> site["Сайт владельца"]
  svc --> state[(".data/state.json: вкл/выкл, настройки, секрет, доставленные версии, подтверждение")]
  svc --> log[(".data/deliveries.jsonl: журнал попыток")]
```

| Файл | Что делает |
|---|---|
| `src/sync.ts` | опрос: список постов (новые первыми, отправка от старых к новым), полный пост, хэш тела; `created`, `edited`, `unpublished` (в `--full`); курсор сдвигается только после доставки |
| `src/deliver.ts` | POST с подписью, повторы (сеть, 408, 425, 429, 5xx; паузы 0 с, 2 с, 10 с, 60 с, 300 с), окончательный отказ на другой 4xx, запись в журнал |
| `src/net.ts` | защита от SSRF: только https, адрес разрешается один раз и проверяется (частные, loopback, link-local, CGNAT, multicast, `169.254.169.254`, `fc00::/7`), соединение идёт на проверенный адрес (против DNS rebinding), без редиректов |
| `src/html.ts` | HTML из дерева `content`: экранирование, ссылки только http(s), mailto, tel, абсолютные адреса картинок |
| `src/verify.ts` | подтверждение домена: TXT `_seomeow-verify.<домен>` со значением `seomeow-site-verification=<код>` или `<meta name="seomeow-site-verification" content="<код>">` на главной; неудачная перепроверка снимает подтверждение |
| `src/indexing.ts` | план индексации по постам: `keep`, пока домен не подтверждён, страница не на подтверждённом хосте или не ответила 200 |
| `src/state.ts`, `src/settings.ts` | состояние как строка `extension_installation`: выключено по умолчанию; ключи и значения по умолчанию из манифеста; файл с секретом пишется с правами 0600 |
| `receivers/` | `node/receiver.mjs` (без зависимостей, сохраняет страницы и отдаёт их на `/blog/`), `express/server.mjs`, `nextjs/app/api/seomeow/route.ts` и пример страницы, `wordpress/seomeow-site-sync/` (плагин) и `wordpress/test/run.sh` |

Тело вебхука - конверт `WebhookEvent` из SDK, тип `post.changed`:

```json
{
  "id": "evt_6c6a07ace75e480e1677b9ea635dde25",
  "type": "post.changed",
  "schema_version": 1,
  "created_at": "2026-08-05T20:07:09Z",
  "channel_id": "<uuid канала>",
  "data": {
    "action": "created",
    "publish_mode": "publish",
    "blog_url": "https://<канал>.seomeow.com",
    "slug": "200-...",
    "post_id": "<uuid поста>",
    "post": { "id": "...", "slug": "200-...", "title": "...", "description": "...", "html": "<p>...</p>", "text": "...", "content": {}, "tags": [], "created_at": "...", "last_modified_at": "...", "preview_image": null, "read_time_minutes": 1, "seomeow_url": "https://<канал>.seomeow.com/post/200-...", "site_url": "https://example.com/blog/200-..." }
  }
}
```

`id` одинаков для одной и той же версии поста при каждой попытке и каждом новом запуске (хэш канала, поста, действия, тела и `publish_mode`), поэтому приёмник отбрасывает повтор по нему. `unpublished` приходит без `post`. Заголовки: `X-SeoMeow-Signature: t=<unix>,v1=<hex>`, `X-SeoMeow-Event`, `X-SeoMeow-Event-Id`, `Idempotency-Key`, `X-SeoMeow-Delivery-Attempt`. Пример целиком - `mvp/site-sync/live/payload-sample.json` в рабочих материалах программы и `out/payload-sample.json` после `npm run demo`.

## Статус по частям

| Часть | Где | Состояние на 2026-12-01 | Следующий шаг и за кем |
|---|---|---|---|
| Доставка вебхуком | seomeow-open `extensions/site-sync` | работает: опрос API, подпись, повторы, идемпотентность, журнал, SSRF; проверено на живом блоге | доставка из самого SeoMeow без своего сервера - S1, S3 (команда); где жить доставщику - решение команды |
| Приёмники | seomeow-open `extensions/site-sync/receivers` | все четыре проверены вживую: Node, Next.js 15 (`next build && next start`), Express 5, WordPress 6 в Docker; slug только как имя файла (без `.`, `..`, путей) | Next.js на хранилище без диска, картинка записи в WordPress - задачи для контрибьюторов 4, 5 |
| Подтверждение домена | `src/verify.ts` | работает: TXT и мета-тег, мета-тег проверен на локальном сайте, TXT - тестами с подменённым резолвером (положительный ответ настоящего DNS требует записи на своём домене) | живая проверка TXT на домене команды - Алекс или команда (запись DNS); хранение и ежедневная перепроверка в backend - S1 (команда) |
| canonical, 301, sitemap, llms.txt | blogs (приватный) | не применяется: блог всегда ставит canonical на свою страницу; сервис только считает план (`npm run cli -- plan`) | S2, S4 (команда); до этого режим фактически `keep` |
| IndexNow | seo-meow/indexnow | без изменений | S5 (команда), после S2 |
| Кабинет и бот | blogs, post-bot | карточка в разделе «Скоро», переключателя нет; `site-sync` не в `SEOMEOW_EXTENSIONS_AVAILABLE` | S4, S6 (команда), только вместе с S1-S3 |
| Каталог | seomeow-open: манифест, страница, промпт, этот документ | `beta`, шаги «Как подключить» по факту, промпт ИИ-чата ведёт по приёмнику и сервису | - |

Почему canonical и 301 не собраны даже за флагом: это правка страниц блога в закрытом репозитории, и без подтверждения домена в backend и проверки страницы перед каждой сменой адреса она опасна (пост выпадает из поиска или поддомен становится открытым редиректом). Сервис уже считает тот же план, что должен применять блог, - это контракт для S2 и S4.

## Что делает (продукт)

**Автору канала.** Пост из Telegram сам становится полноценной страницей его сайта: с заголовком, текстом, картинками и тегами, без ручного копирования. Сайт получает контент и поисковый трафик, канал остаётся источником. Автор выбирает, где поисковики считают пост «главным»:

| Режим | Страница на SeoMeow | Страница на сайте | sitemap, llms.txt, IndexNow SeoMeow |
|---|---|---|---|
| `keep` (по умолчанию) | как сейчас, canonical на себя | сайт решает сам | пост остаётся |
| `canonical_to_site` | открывается читателям, `rel="canonical"` на страницу сайта | главная | пост уходит |
| `redirect_to_site` | адрес поста отдаёт 301 на страницу сайта; главная и списки блога `noindex, follow` | единственная | пост уходит |

**Читателю.** Одинаковый пост по ссылке из Telegram, из поиска и с сайта автора. В режиме `redirect_to_site` ссылка на пост в блоге SeoMeow ведёт сразу на сайт автора.

**Поисковикам и ИИ-ассистентам.** Одна главная страница у каждого поста вместо двух одинаковых: `rel="canonical"` или постоянный редирект, оба способа Google называет сильными сигналами (документ «How to specify a canonical URL», обновлён 2026-07-10). SeoMeow перестаёт отправлять такой пост в свои карты сайта, llms.txt и IndexNow.

Что расширение делать не будет: хранить пароли и ключи от сайта (WordPress получает тот же вебхук через плагин, а не через REST API с паролем приложения), публиковать на сайт посты, которые не показаны в блоге (скрытые, с рекламной маркировкой по `ads-erid`), отправлять адреса чужого домена в IndexNow, переносить весь блог на свой домен (это `custom-domain`), показывать ленту-анонс (это `embed`).

## Целевая архитектура (продукт)

Целевая схема: доставка из самого SeoMeow, без своего сервера у автора. Сегодня роль доставщика выполняет открытый сервис `extensions/site-sync`, который разработчик сайта запускает сам; новые стрелки ниже, кроме забора по API, в SeoMeow ещё не построены:

```mermaid
flowchart LR
  owner["Автор: кабинет /dashboard/extensions"] -- "PUT /api/v1/admin/extensions/site-sync {enabled, settings}" --> inst[("backend: extension_installation")]
  owner -- "POST .../site-sync/verification, .../check" --> ver["backend: SiteVerificationService"]
  ver -- "TXT _seomeow-verify.host" --> dns["DNS сайта"]
  ver -- "GET https://host/ (meta)" --> site["Сайт владельца"]
  ver --> db[("backend: site_sync_site, site_sync_secret, site_sync_post, site_sync_delivery")]
  tg["crawl-bot, post-bot"] -- "Pulsar seomeow/tg/message" --> post["backend: PostService"]
  post -- "Pulsar seomeow/post/post-changed (+canonicalUrl)" --> disp["site-sync-dispatcher (Rust)"]
  post -- "тот же топик" --> inx["indexnow: пропуск canonicalUrl != null"]
  disp -- "GET /internal-api/v1/extensions/site-sync/targets" --> db
  disp -- "GET /api/v1/posts/{slug} по Host" --> post
  disp -- "POST webhook_url, X-SeoMeow-Signature" --> site
  disp -- "GET страницы поста: 200?" --> site
  disp -- "POST /internal-api/.../deliveries, .../posts" --> db
  blog["blogs: страница поста, sitemap, llms.txt"] -- "GET /api/v1/extensions (по Host): mode_effective" --> inst
  blog -- "GET /api/v1/posts...: siteCanonicalUrl" --> post
  pull["Сайт в режиме api_pull (работает сегодня)"] -- "GET /api/v1/posts, /api/v1/posts/{slug}" --> post
  reader["Читатель, поисковик"] -- "canonical или 301 на страницу сайта" --> blog
```

Поток доставки:

1. Пост опубликован или изменён в Telegram. Backend сохраняет его и шлёт `post-changed` (как сегодня). Новое: в сообщении поле `canonicalUrl` - адрес страницы сайта, если пост уже переехал, иначе `null`.
2. Доставщик читает `post-changed` своей подпиской, спрашивает backend, включён ли `site-sync` у канала и куда слать (кэш 60 секунд, как крейт `client-extensions` в indexnow#22). Выключено или нет `webhook_url` - сообщение подтверждается и больше ничего не происходит.
3. Доставщик берёт пост через публичный API по хосту канала: так на сайт уходит ровно то, что видит читатель блога. 404 (пост скрыт, удалён в Telegram, скрыт по `ads-erid`) - событие `unpublished`.
4. HTML собирается тем же кодом, что полный текст в RSS (`services/rss-server/src/content_render.rs` в seo-meow/rss, вынести в крейт). Правка без изменения текста (хэш `content`, `title`, `tags` тот же) не отправляется.
5. POST на `webhook_url` с подписью. 2xx - доставлено; иначе повторы. Если в ответе `{"url": "https://..."}` на подтверждённом хосте, это адрес страницы; иначе адрес из `post_url_pattern`.
6. Доставщик проверяет адрес страницы GET-запросом (200, тот же хост, без редиректа на другой хост) и сообщает backend. Только после этого backend начинает отдавать `siteCanonicalUrl` у поста (если режим не `keep` и домен подтверждён) и шлёт `post-changed` с `canonicalUrl`, чтобы IndexNow один раз сообщил поисковикам об изменении адреса SeoMeow.

Почему доставщик - отдельный сервис, а не backend: исходящие запросы на адреса, которые вводит пользователь, - главный риск SSRF. Отдельный сервис без доступа к базе и внутренним сетям SeoMeow ограничивает ущерб при ошибке в фильтре адресов. Так же устроены остальные потребители `post-changed` (indexnow, sitemapper, rss). Решение за командой (вопрос 3 в «Рисках»).

## Модель данных

Все таблицы - в backend, модуль `site-sync` (новый). Строка установки `extension_installation` с настройками из манифеста - общая для всех расширений (backend#37).

```sql
-- Сайт канала и подтверждение владения. Один сайт на канал в первой версии.
create table site_sync_site (
  channel_id      uuid primary key,
  host            text not null,          -- нижний регистр, punycode, без порта: example.com
  token           text not null,          -- 128 бит, base32; новый при смене host
  method          text,                   -- dns_txt | meta_tag: каким способом прошла последняя проверка
  status          text not null,          -- pending | verified | lost
  verified_at     timestamptz,
  checked_at      timestamptz,
  fail_count      int not null default 0, -- подряд неудачных ежедневных проверок
  last_error      text
);

-- Секрет подписи вебхуков. Хранится зашифрованным (AES-GCM, ключ из env), показывается владельцу один раз.
create table site_sync_secret (
  channel_id      uuid primary key,
  secret_enc      bytea not null,
  previous_enc    bytea,                  -- прежний секрет на 24 часа после ротации: подписываем обоими (v1=...,v1=...)
  rotated_at      timestamptz
);

-- Где пост живёт на сайте.
create table site_sync_post (
  channel_id      uuid not null,
  post_id         uuid not null,
  owner_url       text not null,
  url_source      text not null,          -- response | pattern
  content_hash    text not null,          -- что отправили последним
  page_status     text not null,          -- ok | missing | error | unchecked
  page_checked_at timestamptz,
  primary key (channel_id, post_id)
);

-- Журнал доставок, 30 дней.
create table site_sync_delivery (
  id              uuid primary key,       -- он же id события в конверте
  channel_id      uuid not null,
  post_id         uuid not null,
  change          text not null,          -- created | edited | unpublished | test
  attempt         int not null,
  status          text not null,          -- pending | delivered | failed | gave_up
  http_status     int,
  error           text,                   -- короткий код: timeout, tls, blocked_address, http_5xx...
  next_attempt_at timestamptz,
  created_at      timestamptz not null
);
```

`siteCanonicalUrl` поста не хранится отдельно, а вычисляется при чтении: установка `site-sync` включена, `site_sync_site.status = verified`, режим не `keep`, у поста `page_status = ok`, хост `owner_url` равен `host`. Любое условие не выполнено - `null`. Поэтому выключение, потеря подтверждения или смена режима действуют сразу во всех местах, которые читают это поле.

## API и события

### Конверт и тело вебхука

Один формат для рабочего минимума и для будущего доставщика SeoMeow, чтобы приёмники на сайтах не переписывались: тело, заголовки и правило `id` - как в разделе «Архитектура рабочего минимума» выше (эталон - `extensions/site-sync/src/types.ts` и `src/deliver.ts`). Конверт - `WebhookEvent` из `packages/sdk/src/webhook.ts` (`schema_version: 1`), подпись проверяется `verifyWebhookSignature` из SDK.

- `data.action`: `created`, `edited` (изменился текст, заголовок, описание, теги или картинка), `unpublished` (пост больше не показан в блоге; без `post`). В продукте добавится `test` (кнопка «Отправить тестовое событие»). В плане до 01.12 поле называлось `change`, а адрес на сайте - `suggested_url`; рабочий минимум закрепил `action` и `post.site_url`, теги - массивом строк.
- Адреса картинок абсолютные, на CDN SeoMeow. Сайт может скачать их к себе.
- `post.site_url` - `post_url_pattern` с подставленным `slug`, если шаблон задан.
- Ответ сайта: любой 2xx. Тело необязательно; `{"url": "https://example.com/blog/..."}` сообщает адрес созданной страницы (в продукте принимается, только если хост совпадает с подтверждённым), `{"duplicate": true}` - событие уже было. Тело ответа читается до 64 КБ.
- Повторы в рабочем минимуме: 5 попыток с паузами 0 с, 2 с, 10 с, 60 с, 300 с; не доставленный пост остаётся в очереди до следующего опроса с тем же `id`. В продукте (очередь Pulsar): через 1 минуту, 5 минут, 30 минут, 2 часа, 6 часов, 24 часа, затем `gave_up`; 410 от сайта - сразу `gave_up`. Каждая попытка - тот же `id`: получатель обязан не создавать дубль по повторному `id` (окно подписи 300 секунд от повтора не защищает, это отмечено в SECURITY-REVIEW).
- Порядок: в рабочем минимуме посты отправляются по одному, от старых к новым. В продукте события одного поста - по очереди (ключ сообщения Pulsar - id поста), разные посты - параллельно, не больше 2 одновременных запросов на канал.

### API кабинета (только владелец канала текущего хоста, Keycloak)

| Метод и путь | Что делает |
|---|---|
| `PUT /api/v1/admin/extensions/site-sync` | общий для всех расширений: включить, выключить, сохранить настройки (backend#37) |
| `POST /api/v1/admin/extensions/site-sync/verification` | начать проверку для `host` из `site_url`: вернуть `token`, запись TXT `_seomeow-verify.<host>` со значением `seomeow-site-verification=<token>` и мета-тег `<meta name="seomeow-site-verification" content="<token>">` |
| `POST /api/v1/admin/extensions/site-sync/verification/check` | проверить сейчас (не чаще раза в 30 секунд на канал) |
| `GET /api/v1/admin/extensions/site-sync/status` | подтверждение, последние 20 доставок, сколько постов на сайте и сколько ждут страницы, действующий режим |
| `POST /api/v1/admin/extensions/site-sync/secret` | выпустить или сменить секрет, ответ показывает его один раз |
| `POST /api/v1/admin/extensions/site-sync/test` | отправить событие `test` (не чаще 5 раз в 10 минут) |
| `POST /api/v1/admin/extensions/site-sync/backfill` | дослать посты с даты (не раньше 90 дней, не больше 500 постов за раз): для первого подключения и после перерыва |

### Внутренний API (для доставщика, только с сервисным токеном)

`GET /internal-api/v1/extensions/site-sync/targets?channelId=` - включено ли, `webhook_url`, `post_url_pattern`, `publish_mode`, подтверждённый `host`, секреты. `POST /internal-api/v1/extensions/site-sync/deliveries` - запись попытки. `POST /internal-api/v1/extensions/site-sync/posts` - адрес страницы и результат проверки. Сегодня `/internal-api/*` закрыт только сетью (ARCHITECTURE.md, раздел 1): выдавать секреты через него можно только после проверки сервисного токена на уровне приложения.

### Публичный API (читает блог)

- `GET /api/v1/extensions` по Host (backend#37): у `site-sync` в `settings` - вычисленные поля `mode_effective` (`keep`, если домен не подтверждён, иначе выбранный режим) и `site_url`. Сам владелец записать их не может: это не его настройки, а результат проверки.
- `PostItem` и `PostDetails`: новое необязательное поле `siteCanonicalUrl` (см. «Модель данных»). Старые клиенты его не замечают.

### События

- Вход: `persistent://seomeow/post/post-changed` (`PostChangedMessage`: `type` CREATED/EDITED, `id`, `slug`, `link`, `channel`) плюс новое необязательное поле `canonicalUrl`. Удаление поста в Telegram уже приходит как EDITED (`PostService.unpublishDeletedInTelegram` вызывает `notifyEdited`).
- Выход: вебхук `post.changed` (см. выше). Событие уже есть в схеме манифеста (`EXTENSION_EVENTS` в SDK), новых типов событий не нужно.
- Смена режима или подтверждения: backend шлёт `post-changed` EDITED по затронутым постам канала (пачками, не больше 1000 в минуту), чтобы IndexNow сообщил поисковикам о новых canonical и 301 на адресах SeoMeow.

## Правила индексации (настройки -> HTML)

| Где | `keep` | `canonical_to_site` (пост с `siteCanonicalUrl`) | `redirect_to_site` (пост с `siteCanonicalUrl`) |
|---|---|---|---|
| Страница поста | как сейчас | `<link rel="canonical" href="<siteCanonicalUrl>">`, `og:url` и `BlogPosting.url`/`mainEntityOfPage` - тот же адрес; robots как сейчас (Google не советует `noindex` для выбора canonical) | 301 на `siteCanonicalUrl` (`Cache-Control: public, max-age=3600`, чтобы браузеры не запомнили редирект навсегда) |
| Главная, `/blog`, теги, архив | как сейчас | как сейчас | `noindex, follow`, если в блоге не осталось ни одного поста без `siteCanonicalUrl` |
| `/sitemap.xml`, `/sitemap-archive.xml` | как сейчас | без этого поста | без этого поста; хабы с `noindex` тоже убираются |
| `/llms.txt` | как сейчас | без этого поста; строка «Основной сайт автора: <site_url>» | то же |
| IndexNow SeoMeow | как сейчас | адрес не отправляется (`canonicalUrl != null`) | то же |

Пост без `siteCanonicalUrl` (страница на сайте ещё не появилась, проверка не прошла, домен не подтверждён) остаётся как в `keep`. Ручное `indexOverride: NOINDEX` у поста главнее всего.

## Подтверждение домена

- Хост берётся из `site_url`, сравнивается точно (нижний регистр, punycode): `blog.example.com` и `example.com` - разные сайты. canonical и редирект ведут только на подтверждённый хост.
- Способы: TXT `_seomeow-verify.<host>` = `seomeow-site-verification=<token>` или мета-тег в `<head>` главной `https://<host>/`. Достаточно любого.
- Проверка: при нажатии «Проверить» и раз в сутки. Три неудачи подряд - `lost`: `mode_effective` становится `keep`, все `siteCanonicalUrl` канала - `null`, владельцу уходит уведомление (S6). Удачная проверка возвращает `verified` без новых действий владельца.
- Смена `site_url` на другой хост - новый токен и `pending`; режим действует как `keep`, пока новый хост не подтверждён.
- Два канала одного автора на одном сайте: у каждого свой токен, две TXT-записи с разными значениями допустимы.

## Состояния интерфейса

Кабинет (на «вы», как весь кабинет):

| Состояние | Что видно |
|---|---|
| Выключено | описание, переключатель; настройки сохранены, если были |
| Включено, нет `webhook_url` и доставка `webhook`/`wordpress` | «Укажите адрес вебхука, чтобы посты начали приходить на сайт» |
| Нет секрета | кнопка «Выпустить секрет»; секрет показывается один раз с кнопкой «Скопировать» |
| Домен не подтверждён | запись TXT и мета-тег с кнопками «Скопировать», «Проверить»; выбор режима индексации заблокирован с подписью «Сначала подтвердите сайт» |
| Подтверждён | «Сайт example.com подтверждён <дата>», режимы доступны; у `redirect_to_site` предупреждение и подтверждение в диалоге |
| Подтверждение пропало | «Не нашли код на example.com с <даты>. Пока он не найден, страницы SeoMeow снова главные» |
| Доставки | последние 20: дата, пост, статус, код ответа; «Отправить тестовое событие», «Дослать пропущенные» |
| Посты | «На сайте: N. Ждут страницы: M» со ссылкой на список ждущих |

Блог: внешних отличий нет, кроме canonical, редиректа и состава карт сайта. Новых блоков на странице поста в первой версии нет.

## Где живёт код

| Что | Репозиторий | Доступ | Что можно контрибьютору |
|---|---|---|---|
| Манифест | `registry/extensions/site-sync/extension.yaml` | открытый | описание, настройки, `contributors` с первым PR |
| Страница каталога, «Как подключить», блок разработчика | `site/src/guides.ts` (запись `site-sync`), `site/src/render.ts` | открытый | тексты, превью |
| Промпт «Настроить через свой ИИ-чат» | `site/src/devprompt.ts` `siteSyncSetupPrompt` | открытый | да |
| Рабочий минимум: сервис доставки, подтверждение домена, план индексации | `extensions/site-sync/src` | открытый | да, задачи 3, 6 |
| MCP: `list_posts`, `get_post`, `get_extension_setup`, `draft_extension_settings` | `packages/mcp/src/server.ts`, `setup.ts` | открытый | да |
| SDK: клиент API, проверка подписи, эталонные функции | `packages/sdk/src/client.ts`, `webhook.ts`; перенос `html.ts` и типов события из `extensions/site-sync` | открытый | да, задачи 1-2 |
| Приёмники для сайтов | `extensions/site-sync/receivers` (Node, Express, Next.js, WordPress) | открытый | да, задачи 4-5 |
| Этот документ | `docs/extensions/site-sync.md` | открытый | да |
| Подтверждение, таблицы, API, поле `siteCanonicalUrl` | seo-meow/backend: новый модуль `modules/site-sync`, `modules/extension/service`, `modules/post/service` (`PostChangedMessage`, `PostDetails`) | приватный | нет, только команда |
| Доставщик | новый сервис `site-sync-dispatcher` (Rust; крейты `content-render` из seo-meow/rss и `client-extensions` из seo-meow/indexnow) | приватный | нет |
| canonical, редирект, карты сайта, llms.txt, кабинет | seo-meow/blogs: `lib/seo.tsx`, `app/post/[...slug]/page.tsx`, `lib/sitemaps.ts`, `app/llms.txt/route.ts`, `lib/extensions/render/site-sync.ts`, `components/cms/extensions/ExtensionsOverview.tsx` | приватный | нет |
| Пропуск в IndexNow | seo-meow/indexnow | приватный | нет |
| Уведомления | seo-meow/post-bot | приватный | нет |

## Манифест

Файл: `registry/extensions/site-sync/extension.yaml`.

| Поле | Значение | Почему |
|---|---|---|
| `kind` | `builtin` | работает внутри SeoMeow; свои версии - `service` (см. «Как сделать свою версию») |
| `status` | `beta` (с 01.12.2026) | рабочий минимум `extensions/site-sync` запускается и покрыт тестами; `stable` - когда доставку, canonical и 301 делает сам SeoMeow (S1-S5) |
| `scopes` | `posts:read`, `channel:read`, `webhooks` | читать посты и канал, получать вебхуки |
| `events` | `post.changed` | единственное событие, которое нужно сайту |
| `contributors` | пусто | появятся с первым PR |
| `settings.site_url` | обязательно, https | хост для подтверждения и сравнения адресов |
| `settings.webhook_url` | https, для `webhook` и `wordpress` | куда слать; добавлено 01.12.2026, раньше адреса вебхука в настройках не было |
| `settings.post_url_pattern` | `https://example.com/blog/{slug}` | адрес страницы, если сайт не вернул `url` |
| `settings.delivery` | `webhook` (по умолчанию), `wordpress`, `api_pull`, `rss_pull` | `api_pull` работает уже сегодня без расширения; `rss_pull` - когда выкатят `rss` |
| `settings.publish_mode` | `publish` (по умолчанию), `draft` | передаётся сайту в `data.publish_mode`, решает сайт |
| `settings.seomeow_indexing` | `keep` (по умолчанию, до 01.12.2026 было `canonical_to_site`), `canonical_to_site`, `redirect_to_site` | безопасный режим по умолчанию: canonical на ещё не созданные страницы выбросил бы посты из поиска |
| `settings.ownership_verification` | `dns_txt`, `meta_tag` | предпочтительный способ для подсказки в кабинете; проходит любой |

Поправки 01.12.2026: в описании нет Tilda (у Tilda нет API для создания страниц, а импорт RSS как страниц не проверен), у `redirect_to_site` нет обещания «IndexNow пингует домен владельца» (см. «Безопасность» и «Риски»).

## Включение, выключение, повторное включение

Правило всех расширений SeoMeow: выключение не удаляет настроек, полное удаление - отдельная кнопка.

В рабочем минимуме сегодня так и сделано: `npm run enable` создаёт секрет при первом включении; `npm run disable` - ни одного запроса к блогу и к сайту, настройки, секрет, доставленные версии и подтверждение остаются; повторное `npm run enable` продолжает с того же места без повторной отправки; `npm run cli -- reset` удаляет всё. Первый опрос после включения отправляет последние `--limit` постов (по умолчанию 10) как `created`. В продукте:

1. **Включение.** Строка `site-sync` с настройками. Доставка начинается с ближайшего `post-changed`; старые посты - только по кнопке «Дослать пропущенные». Режим индексации не действует, пока домен не подтверждён.
2. **Выключение.** Сразу: доставщик подтверждает события канала и ничего не шлёт; `siteCanonicalUrl` у всех постов и `mode_effective` в публичном списке - `null` и `keep`; блог возвращает canonical на свои страницы, снимает редиректы и `noindex`, посты возвращаются в sitemap и llms.txt (после обновления кэша страниц); backend шлёт `post-changed` по постам, которые были на сайте, и IndexNow снова сообщает об адресах SeoMeow. Сайт владельца не трогается: SeoMeow не удаляет страницы, которые уже доставил.
3. **Повторное включение.** Те же настройки, тот же секрет, тот же токен. Подтверждение проверяется заново до того, как вернутся canonical или редирект. Посты, вышедшие за время выключения, досылаются только по кнопке.
4. **«Удалить данные расширения».** Удаляет строку установки, `site_sync_site`, `site_sync_secret`, `site_sync_post`, `site_sync_delivery` канала. Расширение выключено. Сайт владельца не трогается.
5. **Следа на блоге при выключении нет:** canonical на свою страницу, ни одного редиректа, карты сайта и llms.txt как без расширения, ни одного запроса к сайту владельца.

Поисковики переиндексируют не сразу: после выключения `redirect_to_site` страницы SeoMeow возвращаются в выдачу за дни или недели. Кабинет предупреждает об этом в диалоге.

## Как сделать свою версию

```bash
npx create-seomeow-extension my-site-sync --from site-sync --github ваш-логин
```

Что получится (проверено 01.12.2026 на этой ветке, генератор из рабочей копии): папка `my-site-sync` с `extension.yaml`, где `forked_from: site-sync`, `kind: service`, права `posts:read`, `channel:read`, `webhooks`, событие `post.changed`, `status: planned`, настройки скопированы из встроенного (`site_url`, `webhook_url`, `post_url_pattern`, `delivery`, `publish_mode`, `seomeow_indexing` с `keep` по умолчанию, `ownership_verification`), и сервис на Node (`src/server.js`) с проверкой подписи вебхуков; `npm test` проходит (6 из 6, SDK из рабочей копии: `npm install ../seomeow-open/packages/sdk`, пока он не опубликован в npm).

Своя версия - отдельный сервис, ядро SeoMeow чужой код не исполняет. Проще всего начать с `extensions/site-sync`: он уже читает `listPosts` и `getPost` открытого API канала, собирает HTML и доставляет пост подписанным вебхуком; своя версия может заменить доставку на API своей CMS (Ghost, Strapi, статический генератор) или поменять формат страницы в приёмнике. canonical со стороны SeoMeow такая версия поставить не может: это делает только встроенное расширение после подтверждения домена. Если сайт хочет быть главным уже сейчас, его страница может указывать canonical на себя, а `post_url_pattern` пригодится в день запуска.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт со ссылкой на этот документ.

## Как проверить локально

Открытая часть (Node 20.19 или новее):

```bash
npm install
npx vitest run extensions/site-sync          # сервис, приёмники, подтверждение домена, план индексации (33 сценария, без сети)
cd extensions/site-sync && npm run enable && npm run demo -- --source fixture && cd ../..   # весь путь без сети
cd extensions/site-sync && npm run test:wordpress && cd ../..   # настоящий WordPress в Docker (нужен Docker; клон вне $HOME тоже работает)
# Next.js вживую: скопировать receivers/nextjs/app в пустое приложение Next.js 15, затем
#   SEOMEOW_SITE_SYNC_SECRET=<секрет> SITE_URL=http://127.0.0.1:3011 npx next build && npx next start -p 3011
#   и в extensions/site-sync: SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 npm run cli -- set webhook_url http://127.0.0.1:3011/api/seomeow && SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 npm run sync
# Express вживую: SEOMEOW_SITE_SYNC_SECRET=<секрет> PORT=3012 node receivers/express/server.mjs, webhook_url http://127.0.0.1:3012/api/seomeow
npx vitest run site packages/mcp registry   # страница site-sync (beta, шаги, превью настроек), промпт ИИ-чата, этот документ, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/#/ext/site-sync, документ: http://127.0.0.1:8787/site/dist/docs/extension-site-sync.html
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Забор по API (работает сегодня, без ключа; канал любой опубликованный):

```bash
curl -s "https://<канал>.seomeow.com/api/v1/posts?page=0&size=5" | head -c 500
curl -s "https://<канал>.seomeow.com/api/v1/posts/<slug>" | head -c 500
```

Свой приёмник: `npm run receiver -- --port 8790` поднимает `receivers/node/receiver.mjs` с секретом этой установки, затем `SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 npm run cli -- set webhook_url http://127.0.0.1:8790/seomeow` и `npm run sync`. Фикстуры вымышленного блога - `extensions/site-sync/test/fixtures` (версия 1 и версия 2 «на день позже»). Настоящие посты и персональные данные в фикстуры не класть.

Закрытые части (для команды, после сборки):

```bash
# backend (Testcontainers через colima): подтверждение на заглушке DNS и HTTP, вычисление siteCanonicalUrl, жизненный цикл, API
./gradlew :site-sync:test && ./gradlew :extension-service:test
# доставщик (Rust, Docker): подпись, повторы, фильтр адресов, проверка страницы на локальном HTTP-сервере, без сети
cargo fmt --all -- --check && cargo clippy --workspace && cargo test --all
# blogs (Node 22): canonical, 301, noindex хабов, карты сайта, llms.txt на моке API; «следа нет» при выключенном
yarn test   # tests/siteSyncExtension.test.ts
```

## Приёмочные тесты

Расширение переходит в `beta`, когда каждый пункт закреплён автоматическим тестом в указанном репозитории.

| # | Дано | Когда | Тогда | Где |
|---|---|---|---|---|
| A1 | TXT `_seomeow-verify.example.com` с верным кодом | проверка | `verified`, `method = dns_txt` | backend (заглушка DNS) |
| A2 | мета-тег с верным кодом на `https://example.com/` | проверка | `verified`, `method = meta_tag` | backend (локальный HTTP) |
| A3 | код у `www.example.com`, а `site_url` - `example.com` | проверка | `pending`: хосты сравниваются точно | backend |
| A4 | `site_url` на `127.0.0.1`, `10.0.0.5`, `169.254.169.254`, `[::1]`, имя, которое резолвится в частный адрес | проверка мета-тега | запрос не уходит, `last_error = blocked_address` | backend |
| A5 | подтверждён, три ежедневные проверки подряд неудачны | задача проверки | `lost`, `mode_effective = keep`, у всех постов `siteCanonicalUrl = null`, событие для уведомления | backend |
| A6 | режим `canonical_to_site`, домен подтверждён, `page_status = ok` | публичный API поста | `siteCanonicalUrl` = адрес страницы | backend |
| A7 | то же, но расширение выключено | публичный API поста и `/api/v1/extensions` | `siteCanonicalUrl = null`, `site-sync` нет в списке включённых | backend |
| A8 | выключили и включили через 5 дней | список и API | те же настройки, секрет и токен; canonical вернулся только после новой проверки | backend |
| A9 | «Удалить данные расширения» | API | всё по каналу удалено, расширение выключено | backend |
| A10 | чужой канал или без токена | API кабинета; внутренний API без сервисного токена | 403 / 401 / 401 | backend |
| B1 | новый пост, включено, `webhook_url` задан | `post-changed` CREATED | POST с телом по схеме, подпись проходит `verifyWebhookSignature` из SDK | доставщик |
| B2 | сайт отвечает 500 три раза, потом 200 | доставка | 4 попытки по расписанию, один и тот же `id`, итог `delivered` | доставщик |
| B3 | сайт отвечает 410 | доставка | `gave_up` без повторов | доставщик |
| B4 | `webhook_url` на частный адрес или редирект 302 на частный адрес | доставка | запрос не уходит или редирект не выполняется, `blocked_address` | доставщик |
| B5 | правка поста без изменения текста, заголовка и тегов | `post-changed` EDITED | ничего не отправлено | доставщик |
| B6 | пост скрыт по `ads-erid` или удалён в Telegram | `post-changed` EDITED | событие `unpublished` без текста | доставщик |
| B7 | сайт ответил `{"url": "https://evil.example/..."}` при подтверждённом `example.com` | доставка | адрес не принят, берётся `post_url_pattern` | доставщик |
| B8 | страница по адресу отвечает 404 | проверка страницы | `page_status = missing`, `siteCanonicalUrl` не появляется | доставщик, backend |
| B9 | расширение выключено | `post-changed` | ни одного исходящего запроса | доставщик |
| C1 | `canonical_to_site`, у поста `siteCanonicalUrl` | страница поста | canonical, `og:url`, `BlogPosting.url` - адрес сайта; robots без `noindex` | blogs |
| C2 | `redirect_to_site`, у поста `siteCanonicalUrl` | GET страницы поста | 301 на адрес сайта, `Cache-Control: public, max-age=3600` | blogs |
| C3 | `redirect_to_site`, все посты переехали | главная и `/blog` | `noindex, follow`; карты сайта без хабов и постов | blogs |
| C4 | `canonical_to_site`, 2 из 5 постов с `siteCanonicalUrl` | `/sitemap.xml`, `/llms.txt` | 3 поста; в llms.txt строка с сайтом автора | blogs |
| C5 | расширение выключено или `EXTENSIONS_RENDER` не задан | страница поста, карты сайта, llms.txt | как без расширения, даже если API вернул `siteCanonicalUrl` | blogs |
| C6 | канал X и канал Y | страницы постов на их поддоменах | у каждого только свои адреса (канал по Host) | blogs, backend |
| C7 | карточка: домен не подтверждён | кабинет | TXT и мета-тег с кнопками «Скопировать», режимы индексации заблокированы | blogs |
| D1 | `post-changed` с `canonicalUrl` | indexnow | адрес не отправлен ни в IndexNow, ни в Google | indexnow |
| D2 | смена режима на `canonical_to_site` | backend | `post-changed` по постам с `siteCanonicalUrl`, IndexNow отправил адреса SeoMeow один раз | backend, indexnow |
| E1 | подтверждение стало `lost` или 20 доставок подряд `gave_up` | бот | одно уведомление владельцу, без повторов чаще раза в сутки | post-bot |
| E2 | `/extensions` при включённом | бот | строка «Контент на свой сайт» | post-bot (уже есть механизм) |

## Безопасность

- **SSRF.** Адрес вебхука и адрес сайта вводит пользователь. Для каждого исходящего запроса (вебхук, мета-тег, проверка страницы): только `https`, порт 443, имя резолвится, и ни один адрес не из запрещённых сетей (loopback, частные 10/8, 172.16/12, 192.168/16, link-local и `169.254.169.254`, CGNAT 100.64/10, `0.0.0.0/8`, multicast, IPv6 `::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped); соединение идёт на проверенный адрес (защита от DNS rebinding). Вебхук редиректы не выполняет; мета-тег и проверка страницы - до 3 редиректов только в пределах того же хоста. Тайм-аут 10 секунд, тело ответа до 64 КБ (страница - до 512 КБ). Доставщик работает без доступа к базе и внутренним адресам SeoMeow.
- **Открытый редирект и чужой контент.** Без подтверждения домена владелец канала мог бы направить 301 с доверенного поддомена `*.seomeow.com` на фишинговый сайт или отдать canonical постов чужому сайту. Поэтому canonical и редирект - только на подтверждённый хост, адрес из ответа сайта принимается только на этом хосте, подтверждение перепроверяется ежедневно.
- **Секрет.** 32 байта случайных, в базе зашифрован, владельцу показывается один раз, ротация с суточным окном двух подписей (`v1=...,v1=...`, SDK это уже понимает). Секрет не попадает в `settings` (часть настроек публична).
- **Повтор события.** Окно подписи 300 секунд не защищает от повтора внутри окна. Получатель сохраняет `id` обработанных событий (не меньше суток) и не создаёт дубль; так написано в примерах (задачи 4-6).
- **Что уходит на сайт.** Только опубликованное в блоге: пост берётся из публичного API по хосту канала, скрытые и промаркированные `ads-erid` посты не уходят. HTML собирается SeoMeow из сущностей Telegram, но сайт всё равно пропускает его через свой санитайзер.
- **Нагрузка на чужой сайт.** Не больше 2 одновременных запросов на канал, «Дослать пропущенные» - не больше 500 постов за раз, тестовое событие - не чаще 5 раз в 10 минут.
- **Slug как имя файла.** Slug становится именем файла и папки на сайте (`posts/<slug>.json`, `blog/<slug>/`). Разрешено только `^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$` без `..`: сервис не отправляет другие slug (адрес блога задаёт `--blog`, поэтому ответам API он не доверяет), все четыре приёмника отвечают на них 400, а Node-приёмник ещё раз проверяет, что путь лежит внутри своей папки. До 01.12.2026 правило пропускало `.` и `..`: подписанное событие `unpublished` со slug `..` удаляло каталог сайта в Node-приёмнике (нужен был действующий секрет). Исправлено, есть тесты.
- **Адрес блога.** `--blog` задаёт тот, кто запускает сервис, но запросы к нему проверяются так же: только https, все адреса публичные (loopback - только с `SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1`), редиректы не выполняются. Адрес проверяется перед каждым запросом, без закрепления (в отличие от вебхука).
- **Размер и рост.** Тело вебхука - не больше 5 МБ во всех приёмниках (Next.js читает поток и обрывает на 5 МБ, 413; WordPress отвечает 413, но тело уже прочитал PHP, предел задаёт `post_max_size`). Express и Node хранят последние 1000 id событий. Node-приёмник проверяет поля поста перед записью и отвечает 400, а не падает.
- **Независимые проверки.** 01.12.2026 код проверили два независимых агента: первый нашёл обход каталога через slug `.`/`..`, второй (ревью кода приёмников и сетевой защиты) - пять замечаний среднего приоритета: адрес блога без проверки, диапазоны IPv6 `fec0::/10`, `2002::/16`, IPv4-mapped в шестнадцатеричной записи, нет предела тела в Next.js и WordPress, растущий список id в Express, падение Node-приёмника на посте без полей. Всё исправлено, на каждое есть тест. Аудита безопасности человеком нет: перед включением доставки из самого SeoMeow - ревью команды (S1-S3).
- **Внутренний API.** `/internal-api/*` сегодня защищён только сетью; выдача секретов доставщику - только после проверки сервисного токена на уровне приложения.

Уязвимость - по [правилам безопасности](../../SECURITY.md), не в открытом issue.

## Риски и открытые вопросы

1. **Ошибка в режиме бьёт по выдаче.** canonical или 301 на несуществующие или другие по содержанию страницы выбрасывают посты из поиска; Google может игнорировать canonical, если страницы отличаются. Защита: `keep` по умолчанию, проверка 200 каждой страницы, подтверждение домена, диалог с предупреждением. Насколько быстро выдача восстанавливается после выключения, не проверено: это оценка, не обещание.
2. **IndexNow для домена владельца.** Протокол IndexNow требует файл ключа на том же хосте, что и отправляемые адреса (indexnow.org/documentation). SeoMeow может отправлять адреса сайта, только если владелец положит к себе файл ключа SeoMeow. В первой версии не делаем: адреса своего сайта сайт отправляет сам. Возможное продолжение - отдельный ключ на канал и проверка файла вместе с подтверждением домена.
3. **Где жить доставщику.** Рекомендация документа - отдельный сервис на Rust (изоляция исходящих запросов, повторное использование `content_render.rs` и `client-extensions`). Альтернатива - модуль backend: меньше движущихся частей, но исходящие запросы к чужим адресам из процесса с доступом к базе. Решение команды.
4. **HTML поста.** Сегодня HTML из дерева `content` собирают два места: блог (React) и rss (Rust). Вебхук возьмёт вариант rss. Если сайты увидят расхождения с блогом, нужен общий набор тестовых векторов (задача 1 в SDK - эталон для всех трёх).
5. **Переменная окружения раньше кода.** Если добавить `site-sync` в `SEOMEOW_EXTENSIONS_AVAILABLE` до сборки, кабинет покажет рабочий переключатель (он доверяет списку backend), а ничего не произойдёт. Добавлять id только вместе с S1-S4.
6. **Неоплаченные каналы.** Публичный API отдаёт пост с кодом 402. Доставщик и примеры забора должны читать тело и при 402, или команда решает, что `site-sync` - только для оплаченных каналов.
7. **Оценка объёма.** S1-S2 (backend) - 3-4 дня, S3 (доставщик) - 2-3 дня, S4 (блог и кабинет) - 2 дня, S5-S6 - по полдня, плюс ревью безопасности. Это оценка агента, не проверенная командой.

## Дорожная карта

1. Решения команды: где жить доставщику (риск 3), только оплаченные или все каналы (риск 6).
2. Сделано 01.12: рабочий минимум `extensions/site-sync` (опрос API, вебхук, приёмники, подтверждение домена, план индексации) - авторы с разработчиком переносят посты на сайт уже сегодня. Дальше задачи для контрибьюторов 1-6.
3. S1 (подтверждение, таблицы, API кабинета) и S3 (доставщик) за флагами; тестовый канал команды с тестовым сайтом.
4. S2, S4, S5: canonical, редирект, карты сайта, IndexNow. `site-sync` в `SEOMEOW_EXTENSIONS_AVAILABLE` на тестовом канале, статус `beta`.
5. Плагин WordPress (задача 5) в каталог как версия от сообщества; отдельный ключ IndexNow на канал (риск 2); несколько сайтов на канал.

### Декомпозиция для команды (закрытые репозитории)

| # | Репозиторий | Что | Флаг | Готово, когда |
|---|---|---|---|---|
| S1 | backend | модуль `site-sync`: таблицы, подтверждение (DNS через резолвер с тайм-аутом, мета-тег через HTTP с фильтром адресов), ежедневная перепроверка, секрет, API кабинета, внутренний API с сервисным токеном, удаление по «Удалить данные» | `seomeow.site-sync.enabled=false` + id не в `available` | тесты A1-A5, A8-A10 |
| S2 | backend | `siteCanonicalUrl` в `PostItem`/`PostDetails`, `mode_effective` в публичном списке, `canonicalUrl` в `PostChangedMessage`, повторная рассылка `post-changed` при смене режима | тот же | тесты A6, A7, D2 |
| S3 | новый сервис `site-sync-dispatcher` | подписка на `post-changed`, проверка установки (крейт `client-extensions`), пост по публичному API, HTML (крейт из `content_render.rs`), подпись, повторы, журнал, проверка страницы | сервис не стартует без секции `[site_sync]` в конфиге | тесты B1-B9 |
| S4 | blogs | canonical, `og:url`, `BlogPosting.url`, 301, `noindex` хабов, фильтр карт сайта и llms.txt; карточка со всеми состояниями | `EXTENSIONS_RENDER=1`, `NEXT_PUBLIC_EXTENSIONS_API=1` | тесты C1-C7 |
| S5 | indexnow | пропуск адресов с `canonicalUrl` в обоих индексаторах | поле необязательное: без него как раньше | тест D1 |
| S6 | post-bot | уведомление о потере подтверждения и о сбоях доставки | `EXTENSIONS_SYNC_ENABLED` | тест E1 |
| S7 | seomeow-open | сделано 01.12: статус `beta`, рабочий минимум `extensions/site-sync`, шаги «Как подключить» по факту, промпт ИИ-чата, этот документ | выключено по умолчанию | тесты сервиса и витрины, WordPress в Docker |

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, без доступа к закрытым частям; каждая доводит рабочий минимум до продукта. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`. В тестах и фикстурах только вымышленные посты и каналы.

1. **SDK: HTML из дерева `content`.**
   Готово, когда: `extensions/site-sync/src/html.ts` перенесён в `packages/sdk/src/html.ts` как `contentToHtml(content, { baseUrl })` с экспортом из `index.ts`, сервис берёт его из SDK; поддержаны все узлы API (`Block`, `Paragraph`, `Heading` с размером, `Blockquote`, `Pre`, `Code`, `Text`, `Bold`, `Italic`, `Underline`, `Strikethrough`, `Spoiler`, `Url`, `TextLink`, `Email`, `PhoneNumber`, `Mention`, `TextMention`, `Hashtag`, `Cashtag`, `BotCommand`, `SeomeowPostLink`, `SeomeowChannelLink`, `Image` с `alt` из `/resources`, `ImageGallery`); тест `packages/sdk/test/html.test.ts` с векторами XSS (`<script>`, `"><img onerror>`, `javascript:`, `data:`).
2. **SDK: типы и разбор события `post.changed`.**
   Готово, когда: `PostChangedData` и `SyncedPost` из `extensions/site-sync/src/types.ts` перенесены в `packages/sdk/src/site-sync.ts`, есть `parseSiteSyncEvent(body)` (проверяет `type`, `schema_version`, `data.action` и обязательные поля поста, иначе `SeoMeowError`), фикстура `packages/sdk/test/fixtures/site-sync-event.json` - тело из рабочего минимума на вымышленном посте; приёмники Express и Next.js могут взять разбор из SDK.
3. **Надёжность сервиса.**
   Готово, когда: `npm run watch` не запускается вторым экземпляром на том же файле состояния (файл блокировки), журнал `.data/deliveries.jsonl` ротируется по размеру, есть `npm run cli -- resend <slug>` (дослать пост заново с новым id) и `--since <дата>` для первого прохода; тесты на каждое.
4. **Next.js без диска.**
   Готово, когда: маршрут `receivers/nextjs/app/api/seomeow/route.ts` сохраняет пост через интерфейс хранилища (файл по умолчанию, пример с KV или Postgres), после сохранения вызывает `revalidatePath`, `unpublished` снимает страницу; README по шагам для Vercel; тест обработчика без сети.
5. **WordPress: картинка записи и настройки.**
   Готово, когда: плагин скачивает `preview_image` в медиатеку и ставит её картинкой записи (один раз на версию), секрет вводится на странице «Настройки -> SeoMeow» (константа в `wp-config.php` остаётся приоритетной), есть PHPUnit-тест подписи на векторе из `signWebhookPayload`; `npm run test:wordpress` проходит.
6. **Несколько каналов и сайтов.**
   Готово, когда: один процесс `npm run watch` обслуживает несколько пар «канал -> сайт» из файла конфигурации, у каждой своё состояние, секрет и журнал; тест на две пары с разными приёмниками.
7. **Шаблон `--from site-sync`.**
   Готово, когда: `create-seomeow-extension --from site-sync` кладёт в `src/server.js` заготовку `onEvent` для `post.changed` с ветками `created`/`edited`/`unpublished` и ответом `{"url": ...}`, `npm test` в сгенерированной папке проверяет эти ветки; тест генератора в `packages/create-extension/test`.
8. **Английская версия этого документа.**
   Готово, когда: есть `docs/extensions/site-sync.en.md` с теми же разделами, ссылка на неё в начале русской версии, тест «each doc has the summary block…» проходит для обоих файлов.
