# Расширение `site-sync`: посты целиком на сайте владельца канала (план сборки)

> **Что:** документация и план сборки расширения `site-sync` для разработчика и его ИИ-агента: что расширение должно делать, что из этого работает уже сегодня, из каких частей оно собирается, какие тесты считаются приёмкой и что можно взять в работу в открытом репозитории прямо сейчас.
> **Дата:** 2026-12-01. Статус: planned («Скоро»). Кода расширения нет ни в одном репозитории: SeoMeow не отправляет исходящих вебхуков, не умеет подтверждать владение чужим доменом, блог всегда ставит `rel="canonical"` на свою страницу, а включить расширение нельзя (backend не знает id `site-sync`, кабинет показывает его в разделе «Скоро» без переключателя). Уже работает без расширения: сервер любого сайта может забирать посты целиком через открытый API SeoMeow (проверено 01.12.2026 на `alexandr-palchikov.seomeow.com`: `GET /api/v1/posts/{slug}` отдаёт 200 и полное дерево `content`).
> **Главное:** сборка разбита на три независимых потока: доставка (вебхук с полным постом, подпись HMAC как в SDK, повторы, журнал), подтверждение домена (TXT-запись или мета-тег) и индексация (canonical или редирект на страницу сайта, уход поста из sitemap, llms.txt и IndexNow SeoMeow). По умолчанию режим `keep`: canonical и редирект включаются для поста, только когда домен подтверждён и страница поста на сайте ответила 200, иначе пост выпал бы из поиска. Две поправки к прежнему описанию каталога: IndexNow SeoMeow не может отправлять адреса чужого домена (протокол требует файл ключа на том же хосте), а Tilda не даёт API для создания страниц, поэтому она не в списке целей. Сборка - 7 задач команды в закрытых репозиториях и 8 задач в открытом (раздел «Задачи для контрибьюторов»).

## Что делает (после сборки)

**Автору канала.** Пост из Telegram сам становится полноценной страницей его сайта: с заголовком, текстом, картинками и тегами, без ручного копирования. Сайт получает контент и поисковый трафик, канал остаётся источником. Автор выбирает, где поисковики считают пост «главным»:

| Режим | Страница на SeoMeow | Страница на сайте | sitemap, llms.txt, IndexNow SeoMeow |
|---|---|---|---|
| `keep` (по умолчанию) | как сейчас, canonical на себя | сайт решает сам | пост остаётся |
| `canonical_to_site` | открывается читателям, `rel="canonical"` на страницу сайта | главная | пост уходит |
| `redirect_to_site` | адрес поста отдаёт 301 на страницу сайта; главная и списки блога `noindex, follow` | единственная | пост уходит |

**Читателю.** Одинаковый пост по ссылке из Telegram, из поиска и с сайта автора. В режиме `redirect_to_site` ссылка на пост в блоге SeoMeow ведёт сразу на сайт автора.

**Поисковикам и ИИ-ассистентам.** Одна главная страница у каждого поста вместо двух одинаковых: `rel="canonical"` или постоянный редирект, оба способа Google называет сильными сигналами (документ «How to specify a canonical URL», обновлён 2026-07-10). SeoMeow перестаёт отправлять такой пост в свои карты сайта, llms.txt и IndexNow.

Что расширение делать не будет: хранить пароли и ключи от сайта (WordPress получает тот же вебхук через плагин, а не через REST API с паролем приложения), публиковать на сайт посты, которые не показаны в блоге (скрытые, с рекламной маркировкой по `ads-erid`), отправлять адреса чужого домена в IndexNow, переносить весь блог на свой домен (это `custom-domain`), показывать ленту-анонс (это `embed`).

## Статус: planned

| Часть | Где | Что есть сегодня | Что нужно |
|---|---|---|---|
| Забор постов по API | backend (приватный): `PublicPostController`, публичный `/api/v1/posts`, `/api/v1/posts/{slug}` по Host; SDK (открытый): `createClient`, `listPosts`, `getPost` | работает у всех блогов без ключа: пост целиком (дерево `content`, `title`, `description`, `tags`, `createdAt`, `lastModifiedAt`, `previewImage`). Для неоплаченного канала ответ приходит с кодом 402 и тем же телом (так в коде контроллера). HTML из дерева сайт собирает сам: в SDK есть только `contentToText` | `contentToHtml` в SDK (задача контрибьюторам 1) |
| Забор из RSS | seo-meow/rss (приватный, rss#8) | на проде `https://<канал>.seomeow.com/rss` отвечает 404: сервис не выкачен, расширение `rss` за флагом | выкатка rss (не часть site-sync) |
| Вебхук с полным постом | новый сервис-доставщик + backend | нет: исходящих вебхуков в SeoMeow нет. В SDK есть только сторона получателя: `verifyWebhookSignature`, `WebhookEvent`, заголовок `X-SeoMeow-Signature` | задачи S1, S3 |
| Подтверждение домена | backend | нет. Сервис seo-meow/dns управляет только своей зоной SeoMeow через PowerDNS, чужие домены не проверяет | задача S1 |
| canonical, редирект, sitemap, llms.txt | blogs (приватный): `lib/seo.tsx`, `lib/sitemaps.ts`, `app/llms.txt/route.ts`; blogs#63 `lib/extensions/render/site-sync.ts` | canonical всегда на свою страницу (`alternates.canonical: /post/<slug>`); единственное ручное исключение - `indexOverride: NOINDEX` у поста (noindex и вне карты сайта). Рендерер `site-sync` - заглушка без слотов | задачи S2, S4 |
| IndexNow | seo-meow/indexnow (indexnow#22) | пропускает каналы, где выключено расширение `indexnow`; про `site-sync` не знает | задача S5 |
| Карточка в кабинете | blogs#63: `components/cms/extensions/ExtensionsOverview.tsx` | раздел «Скоро», метка «В планах», описание из каталога, без переключателя | задача S4 |
| Бот SeoMeow | post-bot#36: `/extensions` | не покажет: включённым расширение быть не может | строка появится сама; уведомления - задача S6 |
| Каталог | seomeow-open (открытый): манифест, страница, этот документ | страница «Скоро», шаги «как подготовиться», превью настроек, блок разработчика со статусом, промпт ИИ-чата «подготовиться», форма обратной связи | эталонные функции в SDK и примеры получателей (задачи для контрибьюторов) |

Почему не собран рабочий минимум за флагом: нужны backend (таблицы, проверка DNS и HTML чужого сайта), новый сервис исходящих запросов к чужим адресам (защита от SSRF, повторы, журнал), blogs (canonical, редирект, карты сайта, llms.txt, кабинет) и indexnow. Половинчатый минимум опасен для автора: canonical или редирект без проверки, что страница на сайте существует и сайт принадлежит автору, выкидывает посты из поиска или превращает поддомен SeoMeow в открытый редирект. Его не делали.

## Архитектура

Целевая схема (ни одной из новых стрелок сегодня нет, кроме забора по API):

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

Конверт - `WebhookEvent` из `packages/sdk/src/webhook.ts` (`schema_version: 1`). Подпись: `X-SeoMeow-Signature: t=<unix>,v1=<hex>`, `v1` = HMAC-SHA256(secret, `<t>.<сырое тело>`); проверка - `verifyWebhookSignature` из SDK. Дополнительные заголовки: `X-SeoMeow-Event: post.changed`, `X-SeoMeow-Delivery: <id>`, `User-Agent: SeoMeow-SiteSync/1`.

```json
{
  "id": "0f6c1c8e-3f0e-4d55-9b0a-6d3c2a1b9e77",
  "type": "post.changed",
  "schema_version": 1,
  "created_at": "2026-12-01T10:15:00Z",
  "channel_id": "5b0b7a3e-...",
  "data": {
    "change": "created",
    "publish_mode": "publish",
    "channel": { "username": "example_channel", "title": "Пример канала", "blog_url": "https://example-channel.seomeow.com" },
    "post": {
      "id": "be855103-...",
      "slug": "205-primer-posta",
      "title": "Пример поста",
      "description": "Короткое описание до 160 знаков",
      "created_at": "2026-12-01T10:14:00Z",
      "last_modified_at": null,
      "tags": [{ "slug": "seo", "name": "SEO" }],
      "preview_image": "https://example-channel.seomeow.com/cdn/m/205/p.jpg",
      "seomeow_url": "https://example-channel.seomeow.com/post/205-primer-posta",
      "suggested_url": "https://example.com/blog/205-primer-posta",
      "html": "<p><strong>Пример поста</strong></p><p>Текст...</p>",
      "text": "Пример поста\n\nТекст...",
      "content": { "type": "Block", "content": [] }
    }
  }
}
```

- `change`: `created`, `edited` (изменился текст, заголовок или теги), `unpublished` (пост больше не показан в блоге; в `post` только `id`, `slug`, `seomeow_url`), `test` (кнопка «Отправить тестовое событие»).
- Адреса картинок абсолютные, на CDN SeoMeow. Сайт может скачать их к себе.
- `suggested_url` - `post_url_pattern` с подставленным `slug`, если шаблон задан.
- Ответ сайта: любой 2xx. Тело необязательно; `{"url": "https://example.com/blog/..."}` сообщает адрес созданной страницы (принимается, только если хост совпадает с подтверждённым). Тело ответа читается до 64 КБ.
- Повторы: через 1 минуту, 5 минут, 30 минут, 2 часа, 6 часов, 24 часа, затем `gave_up`. 410 от сайта - сразу `gave_up` без повторов. Каждая попытка - тот же `id`: получатель обязан не создавать дубль по повторному `id` (окно подписи 300 секунд от повтора не защищает, это отмечено в SECURITY-REVIEW).
- Порядок: события одного поста доставляются по очереди (ключ сообщения Pulsar - id поста), разные посты - параллельно, не больше 2 одновременных запросов на канал.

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
| Промпт «Настроить через свой ИИ-чат» | `site/src/devprompt.ts` `plannedSetupPrompt` | открытый | да |
| MCP: `list_posts`, `get_post`, `get_extension_setup`, `draft_extension_settings` | `packages/mcp/src/server.ts`, `setup.ts` | открытый | да |
| SDK: клиент API, проверка подписи, эталонные функции | `packages/sdk/src/client.ts`, `webhook.ts`, будущие `html.ts`, `site-sync.ts` | открытый | да, задачи 1-3 |
| Примеры получателей | `examples/site-sync-*` (будут) | открытый | да, задачи 4-6 |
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
| `status` | `planned` | кода нет; `beta` - когда S1-S5 смёржены за флагами |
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

Своя версия - отдельный сервис, ядро SeoMeow чужой код не исполняет. Что можно сделать уже сегодня, без вебхуков SeoMeow: сервис по расписанию читает `listPosts` и `getPost` открытого API канала, собирает HTML (задача 1) и публикует на сайт через API своей CMS (WordPress, Ghost, Strapi, статический генератор). canonical со стороны SeoMeow такая версия поставить не может: это делает только встроенное расширение после подтверждения домена. Если сайт хочет быть главным уже сейчас, его страница может указывать canonical на себя, а `post_url_pattern` пригодится в день запуска.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт со ссылкой на этот документ.

## Как проверить локально

Открытая часть (Node 20.19 или новее):

```bash
npm install
npx vitest run site packages/mcp registry   # страница site-sync («Скоро», шаги, превью настроек), промпт ИИ-чата, этот документ, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/#/ext/site-sync, документ: http://127.0.0.1:8787/site/dist/docs/extension-site-sync.html
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Забор по API (работает сегодня, без ключа; канал любой опубликованный):

```bash
curl -s "https://<канал>.seomeow.com/api/v1/posts?page=0&size=5" | head -c 500
curl -s "https://<канал>.seomeow.com/api/v1/posts/<slug>" | head -c 500
```

Свой получатель вебхука без SeoMeow: шаблон из `--from` отправляет себе подписанное событие (`npm run send-test-event -- 42-test`), подпись проверяется тем же `verifyWebhookSignature`. Фикстура тела `post.changed` для тестов - задача 2. Настоящие посты и персональные данные в фикстуры не класть.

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
2. Задачи SDK 1-3 и пример забора 6 в открытом репозитории: эталон HTML, схема события, адреса; авторы могут переносить посты на сайт уже сегодня.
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
| S7 | seomeow-open | статус `beta`, шаги «Как подключить» по факту, промпт ИИ-чата с настройкой, этот документ | - | тесты витрины |

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, без доступа к закрытым частям. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`. В тестах и фикстурах только вымышленные посты и каналы.

1. **SDK: HTML из дерева `content`.**
   Готово, когда: в `packages/sdk/src/html.ts` есть `contentToHtml(content, { baseUrl })`, экспорт из `index.ts`; поддержаны узлы, которые отдаёт API (`Block`, `Paragraph`, `Heading`, `Blockquote`, `Pre`, `Code`, `Text`, `Bold`, `Italic`, `Underline`, `Strikethrough`, `Spoiler`, `Url`, `TextLink`, `Email`, `PhoneNumber`, `Mention`, `TextMention`, `Hashtag`, `Cashtag`, `BotCommand`, `SeomeowPostLink`, `SeomeowChannelLink`, `Image`, `ImageGallery`; неизвестный узел - его текст; спойлер - обычным текстом или `<details>`, решает автор PR); весь текст экранируется, ссылки только `http(s)` и `mailto`, у внешних `rel="noopener"`, относительные пути картинок (`/cdn/...`) превращаются в абсолютные от `baseUrl`; тест `packages/sdk/test/html.test.ts` с фикстурой вымышленного поста и векторами XSS (`<script>`, `"><img onerror>`, `javascript:`).
2. **SDK: схема события `post.changed` для site-sync.**
   Готово, когда: в `packages/sdk/src/site-sync.ts` есть типы `SiteSyncPostEvent` и `parseSiteSyncEvent(body)` (проверяет `type`, `schema_version`, `data.change` из четырёх значений и обязательные поля поста, иначе бросает `SeoMeowError`), фикстура `packages/sdk/test/fixtures/site-sync-event.json` повторяет пример из этого документа, тест на каждую ветку.
3. **SDK: адрес страницы и сравнение хостов.**
   Готово, когда: `siteSyncPostUrl(pattern, slug)` подставляет `slug` (с кодированием), отклоняет шаблон без `{slug}`, с двумя `{slug}` и не `https`; `sameSiteHost(siteUrl, url)` сравнивает хосты точно, в нижнем регистре и punycode (`пример.рф` и `xn--e1afmkfd.xn--p1ai` - один хост, `www.example.com` и `example.com` - разные); тесты на все случаи.
4. **Пример получателя на Next.js.**
   Готово, когда: в `examples/site-sync-nextjs/` есть route handler `app/api/seomeow/route.ts`, который проверяет подпись `verifyWebhookSignature` по сырому телу, отбрасывает повторный `id`, сохраняет пост (файл MDX или любое хранилище за интерфейсом), отвечает `{"url": ...}`, а на `unpublished` снимает страницу; README по шагам; тест на сырое тело и повтор `id` проходит без сети.
5. **Плагин WordPress (версия от сообщества).**
   Готово, когда: в `examples/site-sync-wordpress/` есть плагин на PHP: REST-маршрут принимает вебхук, проверяет HMAC и метку времени (300 секунд), хранит `seomeow_id` в мета-поле записи, создаёт или обновляет запись по `publish_mode` (`publish` или `draft`), на `unpublished` переводит в черновик, отвечает `{"url": <permalink>}`; секрет вводится в настройках плагина; тест проверки подписи (PHPUnit или php-скрипт) на векторе, подписанном `signWebhookPayload` из SDK.
6. **Пример забора по API (работает уже сегодня).**
   Готово, когда: в `examples/site-sync-pull/` есть скрипт на Node: читает `listPosts` канала через SDK, для новых `slug` берёт `getPost`, собирает HTML (задача 1), пишет статические страницы в папку и запоминает обработанные `slug` и `lastModifiedAt`; читает тело и при коде 402; README «как запустить по расписанию»; тест на подменённом `fetch` без сети.
7. **Шаблон `--from site-sync`.**
   Готово, когда: `create-seomeow-extension --from site-sync` кладёт в `src/server.js` заготовку `onEvent` для `post.changed` с ветками `created`/`edited`/`unpublished`/`test` и ответом `{"url": ...}`, `npm test` в сгенерированной папке проверяет ветку `test`; тест генератора в `packages/create-extension/test`.
8. **Английская версия этого документа.**
   Готово, когда: есть `docs/extensions/site-sync.en.md` с теми же разделами, ссылка на неё в начале русской версии, тест «each doc has the summary block…» проходит для обоих файлов.
