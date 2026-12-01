# Расширение `custom-domain`: блог канала на своём домене (план сборки)

> **Что:** документация и план сборки расширения `custom-domain` для разработчика и его ИИ-агента: что расширение должно делать, что из нужного уже есть в коде, из каких частей оно собирается, какие тесты считаются приёмкой и что можно взять в работу в открытом репозитории прямо сейчас.
> **Дата:** 2026-12-01. Статус: planned («Скоро»). Кода расширения нет ни в одном репозитории: backend находит канал только по хосту `<канал>.seomeow.com`, край сети SeoMeow (Traefik и Varnish) обслуживает только `*.seomeow.com` с одним сертификатом на `*.seomeow.com` и отвечает 404 на любой другой хост, а включить расширение нельзя (backend не знает id `custom-domain`, кабинет показывает его в разделе «Скоро» без переключателя). Сервис seo-meow/dns (синхронизация поддоменов в PowerDNS) в архиве, последний коммит 21.12.2025; зона `seomeow.com` сейчас на Cloudflare с записью на все поддомены, и чужие домены dns никогда не проверял.
> **Главное:** блог уже строит все адреса от хоста запроса, поэтому основная работа - не в блоге, а в трёх местах: backend (домен канала, проверка DNS, поиск канала по своему домену, `baseLink`), край сети (маршрут и сертификат Let's Encrypt для каждого проверенного домена) и блог (301 со старого адреса, кабинет). Проверка - CNAME с домена ровно на `<канал>.seomeow.com`: она одновременно доказывает доступ к DNS и называет канал. Первая версия - только поддомены (`blog.example.com`), корневой домен - второй этап. Сборка - 7 задач команды в закрытых репозиториях и 8 задач в открытом (раздел «Задачи для контрибьюторов»).

## Что делает (после сборки)

**Автору канала.** Блог открывается на его домене, например `https://blog.example.com`, а не на `https://my-shop.seomeow.com`. Все страницы, карты сайта, llms.txt, RSS и ссылки из бота SeoMeow ведут на новый домен. Старый адрес не пропадает: он отдаёт постоянный редирект на тот же путь нового домена, поэтому старые ссылки в Telegram и в поиске продолжают работать. Кабинет остаётся на старом адресе (вход через `auth.seomeow.com` настроен на `*.seomeow.com`).

**Читателю.** Тот же блог по адресу, который он связывает с автором. Ссылка на старый адрес ведёт на ту же страницу нового домена.

**Поисковикам и ИИ-ассистентам.** Одна копия каждой страницы: старый адрес отвечает 301, новый ставит canonical на себя (так блог делает уже сейчас, адрес строится от хоста запроса). Google советует для переезда постоянные редиректы 301 или 308 и держать их как можно дольше, обычно не меньше года (документ «Site Moves and Migrations», обновлён 2026-08-20). Карты сайта и IndexNow начинают сообщать адреса нового домена.

Что расширение делать не будет: регистрировать домены и менять DNS автора (запись автор добавляет сам у своего регистратора или в Cloudflare), обслуживать почту или другие поддомены автора, переносить кабинет на свой домен, показывать блог одновременно на двух адресах без редиректа (это дубли страниц), переносить отдельные посты на сайт автора (это `site-sync`) или показывать ленту-анонс (это `embed`).

## Статус: planned

Проверено 01.12.2026 на проде и в коде:

| Часть | Где | Что есть сегодня | Что нужно |
|---|---|---|---|
| Поиск канала по хосту | backend (приватный): `ChannelService.findInfoByDomain` в `modules/channel/service` | только `<канал>.seomeow.com` (без учёта регистра). До backend#37 60405ae совпадение было по подстроке: `my-shop.seomeow.com.example.net` и `my-shop.seomeow.community` находили блог `my-shop`; исправлено, суффикс должен заканчивать хост | поиск по полю своего домена (задача D2) |
| Адрес блога для других сервисов | backend: `ChannelInfoConverter` (`baseLink = "https://" + <поддомен> + ".seomeow.com"`) | всегда поддомен. От `baseLink` строятся ссылки в `post-changed` (IndexNow, sitemapper), внутренние ссылки между постами, ссылки виджета `embed` (`packages/embed/src/feed.ts`), промпты ИИ-описаний | `baseLink` = свой домен, когда он активен (D2) |
| Домен и проверка | backend | нет ни поля, ни таблицы, ни проверки DNS | таблица и проверка (D1) |
| Маршрут и TLS на краю сети | инфраструктура SeoMeow (Traefik, Varnish); конфигурация не хранится в репозиториях организации (проверено: в blogs только сборка образа, seo-meow/infra - Terraform для GitHub) | сертификат Let's Encrypt `CN=*.seomeow.com`; по хосту `*.seomeow.com` пути `/cdn/*` идут в CDN, `/api/v1/*` в backend, остальное через Varnish в Next.js; на чужой SNI край отдаёт `TRAEFIK DEFAULT CERT` и 404 | маршруты и сертификаты для проверенных доменов (D3, решение Арсеньева) |
| DNS SeoMeow | Cloudflare, запись на все `*.seomeow.com`; seo-meow/dns (Rust, PowerDNS, архив) | любой поддомен `seomeow.com` резолвится в край сети; dns создавал CNAME для каждого канала в своей зоне и чужие домены не проверял | ничего: проверка чужого домена - в backend, не в dns |
| Страницы блога | blogs (приватный): `lib/seo.tsx`, `app/sitemap.xml`, `app/robots.ts`, `app/llms.txt/route.ts`, `lib/host.ts` | все абсолютные адреса (canonical, `og:url`, JSON-LD, sitemap, robots.txt, llms.txt) строятся от хоста запроса; `utils/canonicalHost.ts` и `proxy.ts` редиректят только варианты `*.seomeow.com` (регистр, `_`) | 301 поддомен -> свой домен, кабинет обратно на поддомен, HSTS без `includeSubDomains` (D4) |
| IndexNow | seo-meow/indexnow (indexnow#22) | адрес и `keyLocation` - на хосте из ссылки `post-changed`; файл ключа отвечает блог на хосте, который спросил поисковик (`proxy.ts`, путь `indexnow-` без редиректа) | ничего, если `baseLink` сменится; приёмочный тест D-группы |
| Карта сайтов seomeow.com | landing-server | индекс `seomeow.com` перечисляет `/sitemap.xml` каждого блога на поддомене (`lib/sitemaps.ts`, комментарий) | убирать из индекса блоги со своим доменом (D6) |
| MCP и виджет | seomeow-open (открытый): `packages/mcp/src/guard.ts`, `site/iframe.html` | работают только с `*.seomeow.com`; свой домен - через `SEOMEOW_MCP_ALLOWED_HOSTS` у того, кто запускает MCP | MCP продолжает ходить на поддомен канала; задача 5 для контрибьюторов |
| Карточка в кабинете | blogs#63: `components/cms/extensions/ExtensionsOverview.tsx`, рендерер `lib/extensions/render/custom-domain.ts` | раздел «Скоро», метка «В планах», описание из каталога, без переключателя; рендерер без слотов | все состояния карточки (D4) |
| Бот SeoMeow | post-bot#36: `/extensions` | не покажет: включённым расширение быть не может | строка появится сама; уведомления - D5 |
| Каталог | seomeow-open: манифест, страница, этот документ | страница «Скоро», шаги «как подготовиться», превью настройки `domain`, блок разработчика со статусом, промпт ИИ-чата «подготовиться», форма обратной связи | задачи для контрибьюторов |

Почему не собран рабочий минимум за флагом: блог на своём домене не откроется, пока край сети не примет хост и не выпустит для него сертификат, а конфигурация края не лежит ни в одном репозитории и выкатывается вручную командой. Минимум только в backend (поле домена и поиск по нему) дал бы кабинету переключатель, после которого у автора ничего не происходит, а минимум без проверки DNS позволил бы показать чужой блог на домене, который никто не подтверждал. Ни того, ни другого не делали. Сделана одна подготовительная правка: backend#37 60405ae (точное совпадение суффикса `.seomeow.com`).

## Архитектура

Целевая схема (ни одной из новых стрелок сегодня нет):

```mermaid
flowchart LR
  owner["Автор: кабинет /dashboard/extensions на поддомене"] -- "PUT /api/v1/admin/extensions/custom-domain {enabled, settings.domain}" --> inst[("backend: extension_installation")]
  owner -- "POST .../custom-domain/check" --> chk["backend: CustomDomainService"]
  chk -- "CNAME blog.example.com?" --> rdns["DNS автора (через резолвер)"]
  chk --> tbl[("backend: channel_custom_domain")]
  edge["Край сети: Traefik"] -- "GET /internal-api/v1/custom-domains (только dns_ok, active)" --> tbl
  edge -- "ACME HTTP-01" --> le["Let's Encrypt"]
  chk -- "GET https://blog.example.com/.well-known/seomeow-domain" --> edge
  edge -- "Host: blog.example.com" --> blogs["blogs (Next.js) через Varnish"]
  edge -- "/cdn/*" --> cdn["CDN"]
  edge -- "/api/v1/*" --> api["backend: public API"]
  blogs -- "X-Host: blog.example.com" --> api
  api -- "findInfoByDomain: поле домена" --> tbl
  tbl -- "Pulsar seomeow/channel/channel-updated (baseLink)" --> svc["sitemapper, indexnow, rss, post-bot"]
  reader["Читатель, поисковик"] -- "my-shop.seomeow.com/post/x" --> blogs
  blogs -- "301 https://blog.example.com/post/x" --> reader
```

Поток подключения:

1. Автор включает расширение в кабинете и вписывает домен `blog.example.com`. Backend нормализует его (нижний регистр, punycode, без точки в конце) и отклоняет домены SeoMeow, IP-адреса, корневые домены в первой версии и домен, который уже активен у другого канала. Статус `pending_dns`. Кабинет показывает запись: `blog.example.com CNAME my-shop.seomeow.com`.
2. Автор добавляет запись у себя. Кнопка «Проверить» (и фоновая проверка раз в 10 минут первые сутки, затем раз в час до 7 дней) спрашивает CNAME через резолвер с тайм-аутом. Ответ ровно `my-shop.seomeow.com.` - статус `dns_ok`.
3. Край сети раз в N секунд читает из backend список доменов в статусе `dns_ok` и `active` и строит для каждого маршрут с выпуском сертификата по HTTP-01. HTTP-01 проходит, потому что домен уже указывает на край.
4. Backend проверяет `https://blog.example.com/.well-known/seomeow-domain` с проверкой сертификата: блог отвечает текстом `<id канала>` для этого хоста (маршрут блога сравнивает с `/api/v1/channel`). Совпало - статус `active`, `activated_at`. Не совпало в течение 24 часов - `failed` с причиной (`tls_pending`, `wrong_channel`, `unreachable`).
5. При `active` и включённом расширении: `findInfoByDomain("blog.example.com")` находит канал, `baseLink` канала становится `https://blog.example.com`, backend шлёт `channel-updated`. Блог на поддомене начинает отвечать 301 на свой домен. Sitemapper, IndexNow, rss и бот берут новый `baseLink`.
6. Перепроверка раз в сутки: CNAME пропал или указывает на другой канал три проверки подряд - статус `lost`, `baseLink` возвращается на поддомен, 301 снимается, край убирает маршрут, бот присылает одно уведомление (D5).

Почему проверка в backend, а не в seo-meow/dns: dns управлял только своей зоной SeoMeow (создавал CNAME `<поддомен>.seomeow.com` в PowerDNS по событию `channel-updated`), он в архиве, а зона `seomeow.com` теперь на Cloudflare с одной записью на все поддомены. Чужую зону SeoMeow не контролирует и менять не должен: нужно только прочитать запись, это делает backend.

## Модель данных

Новая таблица в backend (Liquibase YAML, как `modules/extension/service/src/main/resources/db/changes/*.yaml`):

```sql
create table channel_custom_domain (
  channel_id     uuid primary key references channels(id) on delete cascade,
  host           varchar(253) not null,          -- нижний регистр, punycode, без точки в конце: blog.example.com
  status         varchar(16)  not null,          -- pending_dns | dns_ok | active | failed | lost
  last_error     varchar(64),                    -- cname_missing | cname_other_target | cloudflare_proxied | tls_pending | wrong_channel | unreachable
  last_checked_at timestamptz,
  dns_ok_at      timestamptz,
  activated_at   timestamptz,
  lost_since     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- один домен - не больше одного канала, у которого он уже проверен или активен
create unique index channel_custom_domain_host_live on channel_custom_domain (host) where status in ('dns_ok', 'active');
create index channel_custom_domain_status on channel_custom_domain (status);
```

Почему отдельная таблица, а не только поле в `settings` установки: поиск канала по хосту идёт на каждый запрос блога и API и должен быть по индексу; уникальность домена между каналами держит база; статус проверки и даты - не настройки автора. Домен автора хранится в обоих местах: `settings.domain` - то, что он ввёл (переживает выключение, как у всех расширений), `channel_custom_domain.host` - то, что проверяется. Смена домена в настройках = новая строка со статусом `pending_dns`, старый домен перестаёт обслуживаться сразу.

`ChannelInfo` получает поля `customDomain: String?` (только при `active` и включённом расширении) и `subdomainLink: String` (всегда `https://<поддомен>.seomeow.com`, для кабинета и MCP). `baseLink` = `https://<customDomain>` или `subdomainLink`.

## API и события

### API кабинета (только владелец канала текущего хоста, Keycloak)

| Метод | Путь | Что |
|---|---|---|
| `PUT` | `/api/v1/admin/extensions/custom-domain` | общий путь всех расширений: `enabled`, `settings.domain`; backend создаёт или меняет строку `channel_custom_domain` |
| `GET` | `/api/v1/admin/extensions/custom-domain/domain` | `{host, status, lastError, lastCheckedAt, activatedAt, record: {type: "CNAME", name: "blog.example.com", value: "my-shop.seomeow.com"}}` |
| `POST` | `/api/v1/admin/extensions/custom-domain/check` | проверить сейчас; не чаще раза в 30 секунд на канал (429), ответ как у `GET` |

### Внутренний API (для края сети, только с сервисным токеном)

`GET /internal-api/v1/custom-domains` - список `{host, channelId, status}` для `dns_ok` и `active`. Два варианта подключения края, выбирает команда (D3):

- **Traefik HTTP provider.** Отдельный эндпоинт `GET /internal-api/v1/custom-domains/traefik` отдаёт динамическую конфигурацию Traefik: по роутеру на домен (`Host(\`blog.example.com\`)`, `tls.certResolver` с HTTP-01) и те же сервисы, что у `*.seomeow.com` (CDN для `/cdn/`, backend для `/api/v1/`, Varnish для остального). Traefik сам опрашивает его и выпускает сертификаты.
- **Проверка перед выпуском (on-demand TLS, например Caddy).** `GET /internal-api/v1/custom-domains/allowed?domain=blog.example.com` отвечает 200 только для `dns_ok` и `active`, иначе 404. Без такого вопроса край выпускал бы сертификат на любой хост, который кто-то направил на SeoMeow.

### Публичный API (читают блог и сервисы)

- `GET /api/v1/channel` (по `X-Host`) - новые поля `customDomain` и `subdomainLink`, `baseLink` по правилу выше. По хосту своего домена отвечает тем же каналом.
- `findInfoByDomain(host)`: сначала `*.seomeow.com` как сегодня; иначе строка `channel_custom_domain` с этим `host`, статусом `active` и включённым расширением; иначе `ChannelNotFoundException` (404). Так все контроллеры, которые уже берут канал по `X-Host` (`PublicPostController`, `PublicChannelTagController`, `PublicExtensionController`, поиск, формы), работают на своём домене без правок.

### События

- `persistent://seomeow/channel/channel-updated` (`ChannelUpdatedMessage` с `ChannelInfo`): при переходе в `active`, `lost`, при выключении и включении. Потребители берут новый `baseLink`.
- `persistent://seomeow/post/post-changed`: без изменений формата; поле `link` строится от `baseLink`, поэтому после переезда IndexNow получает адреса нового домена. Повторной рассылки по старым постам не нужно: поисковики узнают о переезде по 301.
- Событий в манифесте нет: `events` описывает вебхуки для сторонних сервисов, а у `custom-domain` их нет.

## Проверка домена

- **Поддомен (первая версия).** Запись `CNAME` с домена автора ровно на `<поддомен канала>.seomeow.com`. Совпадение точное, без учёта регистра и точки в конце. Цель называет канал, поэтому человек, который не управляет DNS домена, не может привязать его к своему каналу, а владелец DNS не может случайно отдать домен чужому каналу.
- **Cloudflare с оранжевым облаком.** Проксированный CNAME снаружи виден как адреса Cloudflare, и HTTP-01 Let's Encrypt тоже пойдёт через Cloudflare. Проверка видит A-записи Cloudflare вместо CNAME и пишет `cloudflare_proxied` с подсказкой «Выключите проксирование (серое облако) для этой записи».
- **Корневой домен (второй этап).** На корне зоны CNAME быть не может (RFC 1034, раздел 3.6.2: у узла с CNAME не должно быть других записей, а у корня есть SOA и NS). Вариант: TXT `_seomeow-verify.example.com` с кодом канала из кабинета плюс ALIAS/ANAME или «CNAME flattening» на `<поддомен>.seomeow.com`, либо A и AAAA на адреса края. Адреса края могут меняться, поэтому A-записи - запасной путь, и проверка тогда сравнивает адреса с текущими адресами `<поддомен>.seomeow.com`. Для корня же нужен редирект `www.example.com` -> `example.com`.
- **Резолвер.** Публичные резолверы (1.1.1.1 и 8.8.8.8, ответ должен совпасть у обоих), тайм-аут 3 секунды, без кэша дольше TTL записи. Ответ из частных сетей не принимается.
- **Перепроверка.** Раз в сутки у `active`. Три неудачи подряд - `lost` (см. поток, шаг 6). Повторное появление записи возвращает `dns_ok`, затем `active` после проверки по HTTPS.

## TLS и край сети

- Сертификат выпускается только для домена со статусом `dns_ok` или `active` (список из внутреннего API). Иначе любой, кто направит чужое имя на SeoMeow, заставит край запрашивать сертификаты и съест лимиты.
- Лимиты Let's Encrypt (документ «Rate Limits», обновлён 2026-08-05): до 300 новых заказов на аккаунт за 3 часа, до 50 сертификатов на зарегистрированный домен за 7 дней, до 5 неудачных авторизаций на имя на аккаунт в час. Для блогов на разных доменах лимит 50 на домен не мешает; мешает повтор неудачной проверки, поэтому край не повторяет выпуск чаще раза в час на имя, а backend не держит домен в `dns_ok` дольше 24 часов без успеха.
- Маршрут своего домена повторяет маршрут `*.seomeow.com` по путям: `/cdn/*` - CDN, `/api/v1/*` - backend, остальное - Varnish и Next.js. Varnish уже держит хост в ключе кэша (через один Varnish разные поддомены отдают разные блоги), отдельной настройки не нужно; если кэш где-то чистится по хосту канала, чистить и свой домен.
- Сертификат продлевает край сам. После `lost` или выключения маршрут убирается, сертификат не продлевается.

## Индексация и адреса

| Где | Пока домен не активен | Домен активен |
|---|---|---|
| `https://<поддомен>.seomeow.com/<путь>` | блог как сейчас | 301 на `https://<домен>/<путь>?<запрос>` (кроме путей ниже), `Cache-Control: no-store`, как редирект в `proxy.ts` |
| Кабинет `/dashboard*` | на поддомене | на поддомене; `https://<домен>/dashboard*` - 302 на поддомен (Keycloak знает только `*.seomeow.com`) |
| `/api/*`, `/front-api/*`, `/_next/*`, `/cdn/*`, `/embed`, файл ключа IndexNow | на поддомене | без редиректа на обоих хостах: API и виджеты по-прежнему ходят на поддомен |
| canonical, `og:url`, JSON-LD, sitemap.xml, robots.txt, llms.txt | от поддомена | от хоста запроса, то есть от домена (блог так уже умеет) |
| Индекс карт сайтов seomeow.com (landing-server) | перечисляет `/sitemap.xml` поддомена | блог со своим доменом не перечисляет: индекс может ссылаться только на свой хост, домен автор добавляет в Search Console и Вебмастер сам |
| IndexNow | адреса поддомена | адреса домена (`link` от `baseLink`), файл ключа отвечает на хосте домена |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (`next.config.js`, `lib/embed/page.ts`) | на своём домене без `includeSubDomains`: иначе браузеры читателей на год откажутся открывать по http любые поддомены домена автора (для корневого домена это все его поддомены) |

Автору после переезда: добавить домен в Google Search Console и Яндекс Вебмастер, отправить новую карту сайта. Сколько времени поисковики переносят выдачу, зависит от поисковика: это не обещание.

## Состояния интерфейса

Кабинет (на «вы», как весь кабинет):

| Состояние | Что видно |
|---|---|
| Выключено | описание, переключатель; домен сохранён, если был |
| Включено, домен не введён | поле «Домен блога» с примером `blog.example.com`, подсказка «Лучше поддомен вашего сайта» |
| `pending_dns` | запись `CNAME blog.example.com -> my-shop.seomeow.com` с кнопками «Скопировать» и «Проверить»; «Записи DNS обновляются от нескольких минут до суток» |
| `cname_other_target`, `cloudflare_proxied` | что найдено и что исправить: «Запись указывает на ...», «Выключите проксирование (серое облако)» |
| `dns_ok` | «DNS в порядке. Выпускаем сертификат, обычно это занимает несколько минут» |
| `active` | «Блог открывается на https://blog.example.com с <даты>. Старый адрес переводит на новый»; ссылка на домен; кнопка «Отключить домен» с диалогом |
| `failed` | причина простыми словами и «Проверить снова» |
| `lost` | «С <даты> запись CNAME не находится. Блог снова на https://my-shop.seomeow.com». Кнопка «Проверить» |

Блог: внешне ничего не меняется, кроме адреса. Новых блоков на страницах нет.

## Где живёт код

| Что | Репозиторий | Доступ | Что можно контрибьютору |
|---|---|---|---|
| Манифест | `registry/extensions/custom-domain/extension.yaml` | открытый | описание, настройки, `contributors` с первым PR |
| Страница каталога, «Как подключить», блок разработчика | `site/src/guides.ts` (запись `custom-domain`), `site/src/render.ts` | открытый | тексты, превью |
| Промпт «Настроить через свой ИИ-чат» | `site/src/devprompt.ts` `plannedSetupPrompt` | открытый | да |
| MCP: `get_channel`, `get_extension_setup`, `draft_extension_settings`, разрешённые хосты | `packages/mcp/src/server.ts`, `setup.ts`, `guard.ts` | открытый | да, задачи 4-5 |
| SDK: проверка и нормализация домена, текст записи DNS | `packages/sdk/src/` (будущий `domain.ts`) | открытый | да, задачи 1-3 |
| Виджет `embed` | `packages/embed/src/feed.ts` (ссылки от `baseLink`) | открытый | да, задача 6 |
| Этот документ | `docs/extensions/custom-domain.md` | открытый | да |
| Таблица, проверка DNS, внутренний API, `findInfoByDomain`, `baseLink` | seo-meow/backend: новый модуль `modules/channel/custom-domain`, `modules/channel/service` (`ChannelService`, `ChannelInfoConverter`, `ChannelInfo`), `modules/extension/service` | приватный | нет, только команда |
| Маршруты и сертификаты | конфигурация края сети (Traefik, Varnish), вне репозиториев | приватный | нет |
| 301, кабинет, HSTS, `/.well-known/seomeow-domain` | seo-meow/blogs: `proxy.ts`, `utils/canonicalHost.ts`, `next.config.js`, `lib/embed/page.ts`, `lib/extensions/render/custom-domain.ts`, `components/cms/extensions/ExtensionsOverview.tsx` | приватный | нет |
| Индекс карт сайтов | seo-meow/landing-server | приватный | нет |
| Уведомления | seo-meow/post-bot | приватный | нет |
| seo-meow/dns | архив | - | не трогать: не участвует |

## Манифест

Файл: `registry/extensions/custom-domain/extension.yaml`.

| Поле | Значение | Почему |
|---|---|---|
| `kind` | `builtin` | маршрутизация и сертификаты - только внутри SeoMeow |
| `status` | `planned` | кода нет; `beta` - когда D1-D4 смёржены за флагами и проверены на тестовом канале команды |
| `scopes` | `channel:read` | читать канал; записи постов и вебхуки не нужны |
| `events` | нет | вебхуков у расширения нет |
| `contributors` | пусто | появятся с первым PR |
| `settings.domain` | обязательно, `format: hostname`, пример `blog.example.com` | добавлено 01.12.2026; до этого у расширения не было ни одной настройки, хотя без домена оно бессмысленно |

Поправка 01.12.2026: описание «с TLS-сертификатом и проверкой CNAME» читалось как работающее; теперь в описании «В разработке: кода пока нет» и что работает сегодня (только поддомен).

## Включение, выключение, повторное включение

Правило всех расширений SeoMeow: выключение не удаляет настроек, полное удаление - отдельная кнопка.

1. **Включение.** Строка `custom-domain` с `settings.domain`. Ничего не меняется для читателей, пока домен не станет `active`: до этого блог работает на поддомене.
2. **Выключение.** Сразу: `findInfoByDomain` перестаёт находить канал по домену (на домене - 404 от backend, затем край убирает маршрут при следующем опросе), `baseLink` возвращается на поддомен, `channel-updated` уходит потребителям, 301 с поддомена снимается. Домен в `settings` и строка `channel_custom_domain` остаются (статус меняется на `pending_dns`). DNS автора не трогается: SeoMeow его не контролирует. Если автор оставит CNAME, его домен будет вести на край SeoMeow и получать ошибку; привязать этот домен к другому каналу нельзя, потому что CNAME называет этот канал.
3. **Повторное включение.** Тот же домен из `settings`, проверка DNS заново, затем HTTPS-проверка; сертификат, если ещё действует, выпускать не нужно. До `active` блог на поддомене.
4. **«Удалить данные расширения».** Удаляет строку установки и `channel_custom_domain` канала. Расширение выключено.
5. **Следа при выключении нет:** блог на поддомене без редиректа, все адреса (canonical, карты сайта, llms.txt, IndexNow, ссылки бота) снова от поддомена, край не обслуживает домен.

Предупреждение в диалоге выключения: поисковики увидят, что адреса снова поменялись, и выдача перестроится не сразу. Пока домен с CNAME ещё смотрит на SeoMeow, можно было бы отдавать с него 301 на поддомен, чтобы не терять переходы; в первой версии этого нет (решение команды, риск 4).

## Как сделать свою версию

```bash
npx create-seomeow-extension my-custom-domain --from custom-domain --github ваш-логин
```

Что получится (проверено 01.12.2026 на этой ветке, генератор из рабочей копии на Node 22): папка `my-custom-domain` с `extension.yaml`, где `forked_from: custom-domain`, `kind: service`, `status: planned`, настройка `domain` (`format: hostname`) скопирована из встроенного; права и событие из общего шаблона (`posts:read`, `channel:read`, `webhooks`, `post.changed`) - лишнее уберите; сервис на Node (`src/server.js`) с проверкой подписи вебхуков; `npm test` проходит (6 из 6, SDK из рабочей копии: `npm install ../seomeow-open/packages/sdk`, пока он не опубликован в npm).

Своя версия - отдельный сервис, ядро SeoMeow чужой код не исполняет. Перенести блог SeoMeow на свой домен своей версией нельзя: маршрут и сертификат на краю сети выдаёт только встроенное расширение. Что можно сделать уже сегодня: свой сайт на своём домене, который читает открытый API канала (`listPosts`, `getPost` в SDK) и показывает посты своими страницами - это путь `site-sync` с забором по API, со своими canonical и картой сайта. Обратный прокси на своём сервере на `<канал>.seomeow.com` не годится: блог ставит canonical от хоста запроса, а прокси передаёт хост поддомена, и поисковики увидят дубль.

Как выпустить версию в каталог: [Как выпустить свою версию для других](../publish-your-version.md). Через ИИ-чат: кнопка «Доработать под себя» на странице расширения даёт готовый промпт со ссылкой на этот документ.

## Как проверить локально

Открытая часть (Node 20.19 или новее; на Mac с Apple Silicon - arm64-сборка Node, иначе esbuild генератора не запустится):

```bash
npm install
npx vitest run site packages/mcp registry   # страница custom-domain («Скоро», шаги, превью настройки), промпт ИИ-чата, этот документ, манифест
npm run site:build && python3 -m http.server 8787
# каталог: http://127.0.0.1:8787/site/#/ext/custom-domain, документ: http://127.0.0.1:8787/site/dist/docs/extension-custom-domain.html
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji   # перед PR
```

Что видно снаружи сегодня (любой поддомен, адрес края подставьте свой):

```bash
dig +short my-shop.seomeow.com                       # адреса края сети
echo | openssl s_client -connect my-shop.seomeow.com:443 -servername my-shop.seomeow.com 2>/dev/null | openssl x509 -noout -subject   # CN = *.seomeow.com
echo | openssl s_client -connect my-shop.seomeow.com:443 -servername blog.example.com 2>/dev/null | openssl x509 -noout -subject      # TRAEFIK DEFAULT CERT
curl -sk -o /dev/null -w '%{http_code}\n' --resolve blog.example.com:443:<адрес края> https://blog.example.com/   # 404: чужой хост край не обслуживает
dig +short CNAME blog.example.com                    # так будет выглядеть проверка: ответ должен быть my-shop.seomeow.com.
```

Закрытые части (для команды, после сборки):

```bash
# backend (Testcontainers через colima): нормализация, проверка DNS на заглушке резолвера, статусы, findInfoByDomain, baseLink, внутренний API, жизненный цикл
./gradlew :channel-custom-domain:test :channel-service:test :extension-service:test
# blogs (Node 22): 301 с поддомена, исключённые пути, кабинет на поддомене, HSTS, /.well-known/seomeow-domain на моке API; «следа нет» при выключенном
yarn test   # tests/customDomain.test.ts
# край: стенд с Pebble (тестовый ACME-сервер Let's Encrypt) вместо настоящего Let's Encrypt
```

## Приёмочные тесты

Расширение переходит в `beta`, когда каждый пункт закреплён автоматическим тестом в указанном репозитории (край - проверкой на стенде с Pebble).

| # | Дано | Когда | Тогда | Где |
|---|---|---|---|---|
| A1 | `Blog.Example.COM.`, `пример.рф`, `https://blog.example.com/x` | ввод домена | `blog.example.com`, `xn--e1afmkfd.xn--p1ai`, ошибка «без https:// и пути» | backend, SDK |
| A2 | `seomeow.com`, `x.seomeow.com`, `127.0.0.1`, `example.com` (корень, первая версия), `localhost` | ввод домена | отказ с причиной | backend |
| A3 | CNAME `blog.example.com` -> `my-shop.seomeow.com.` | проверка | `dns_ok` | backend (заглушка резолвера) |
| A4 | CNAME на `other.seomeow.com` | проверка | `pending_dns`, `cname_other_target` | backend |
| A5 | вместо CNAME A-записи Cloudflare | проверка | `pending_dns`, `cloudflare_proxied` | backend |
| A6 | домен `active` у канала X | канал Y вводит тот же домен | отказ «домен уже подключён», X не затронут | backend |
| A7 | `dns_ok`, HTTPS отвечает id канала | проверка по HTTPS | `active`, `baseLink = https://blog.example.com`, событие `channel-updated` | backend |
| A8 | `dns_ok`, HTTPS отвечает id другого канала или ошибка сертификата 24 часа | проверка | `failed` (`wrong_channel` / `tls_pending`) | backend |
| A9 | `active`, три суточные проверки без CNAME | задача перепроверки | `lost`, `baseLink` на поддомен, событие | backend |
| A10 | `active` и расширение включено / выключено | `findInfoByDomain("blog.example.com")` | канал / `ChannelNotFoundException` | backend |
| A11 | `my-shop.seomeow.com.example.net`, `my-shop.seomeow.community` | `findInfoByDomain` | не найдено (уже есть: backend#37 60405ae) | backend |
| A12 | выключили и включили | API и статусы | тот же домен, `pending_dns`, `active` только после новых проверок | backend |
| A13 | «Удалить данные расширения» | API | строка установки и домена удалены | backend |
| A14 | чужой канал; внутренний API без сервисного токена | API кабинета; `/internal-api/v1/custom-domains` | 403; 401 | backend |
| A15 | `pending_dns`, `failed`, `lost` | внутренний список и `allowed?domain=` | домена нет / 404 | backend |
| B1 | домен `active` | `GET https://my-shop.seomeow.com/post/x?a=1` | 301 на `https://blog.example.com/post/x?a=1`, `Cache-Control: no-store` | blogs |
| B2 | домен `active` | `/dashboard`, `/api/v1/channel`, `/front-api/...`, `/embed`, `/_next/...`, файл ключа IndexNow на поддомене | без редиректа | blogs |
| B3 | домен `active` | `https://blog.example.com/dashboard` | 302 на поддомен | blogs |
| B4 | домен `active` | страница поста, `/sitemap.xml`, `/robots.txt`, `/llms.txt` на домене | все абсолютные адреса на `blog.example.com` | blogs |
| B5 | на своём домене | любой ответ | `Strict-Transport-Security` без `includeSubDomains`; на поддомене как раньше | blogs |
| B6 | расширение выключено или флаг не задан | поддомен | ни одного редиректа, как сегодня | blogs |
| B7 | `GET /.well-known/seomeow-domain` на домене и на поддомене | маршрут блога | id канала этого хоста, `text/plain`, без кэша | blogs |
| B8 | карточка: `pending_dns`, `cloudflare_proxied`, `active`, `lost` | кабинет | тексты и кнопки из «Состояний интерфейса» | blogs |
| C1 | домен `dns_ok` | край опрашивает список | маршрут и сертификат от Pebble, `https://blog.example.com/cdn/...` и `/api/v1/...` идут туда же, куда у поддомена | край (стенд) |
| C2 | домена нет в списке | TLS на этот SNI | сертификат не запрашивается, 404 | край (стенд) |
| D1 | `baseLink` сменился | `post-changed` по новому посту | IndexNow получает `https://blog.example.com/post/...` и `keyLocation` на том же хосте | indexnow |
| D2 | блог со своим доменом | индекс карт сайтов seomeow.com | его `/sitemap.xml` в индексе нет | landing-server |
| E1 | статус стал `active` или `lost` | бот | одно сообщение владельцу | post-bot |
| E2 | `/extensions` при включённом | бот | строка «Свой домен» | post-bot (уже есть механизм) |

## Безопасность

- **Захват чужого домена.** Привязать можно только домен, чей DNS указывает CNAME ровно на поддомен этого канала. Без этого владелец канала мог бы показать свой блог на чужом домене, если тот когда-то смотрел на SeoMeow. Уникальный индекс по `host` для `dns_ok` и `active` не даёт двум каналам держать один домен.
- **Сертификаты по требованию.** Край выпускает сертификат только для домена из списка backend. Иначе любой может направить тысячи имён на край и исчерпать лимиты Let's Encrypt для всех блогов.
- **Хост вне списка.** До правки backend#37 60405ae `findInfoByDomain` находил канал по подстроке `.seomeow.com`; с краем, который принимает чужие хосты, это дало бы показ чужого блога на домене `my-shop.seomeow.com.attacker.example`. Теперь суффикс должен заканчивать хост (тест A11). Тот же принцип для своего домена: точное совпадение `host`, только `active`.
- **Заголовок `X-Host`.** Публичный API берёт канал по `X-Host` от кого угодно. Это допустимо, потому что данные публичные, но кабинетные операции (`ChannelSecurityService`) по своему домену не разрешать: кабинет живёт только на поддомене.
- **HSTS.** На своём домене без `includeSubDomains` (см. таблицу индексации): заголовок с ним сломал бы автору http-доступ ко всем поддоменам его домена на год.
- **Проверка по HTTPS.** Запрос идёт только на проверенный домен, порт 443, с проверкой сертификата, без перехода по редиректам, тайм-аут 10 секунд, тело до 1 КБ; адреса из частных и служебных сетей (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254`, `100.64.0.0/10`, `::1`, `fc00::/7`, `fe80::/10`) не принимаются, соединение идёт на проверенный адрес (защита от DNS rebinding).
- **Кабинет и cookies.** Вход и токены остаются на поддомене; на своём домене нет ни кабинета, ни cookies входа SeoMeow.
- **Внутренний API.** `/internal-api/*` сегодня защищён только сетью; список доменов для края - только с сервисным токеном на уровне приложения.

Уязвимость - по [правилам безопасности](../../SECURITY.md), не в открытом issue.

## Риски и открытые вопросы

1. **Край сети - решение и работа инфраструктуры.** Traefik HTTP provider или on-demand TLS с вопросом к backend (раздел «TLS и край сети»), где хранится конфигурация, кто выкатывает. Без этого расширение не собрать. Решение Арсеньева.
2. **Корневые домены.** Многие авторы захотят `example.com`. Первая версия - только поддомены; второй этап - TXT и ALIAS или A-записи, со всеми оговорками про смену адресов края.
3. **Кому доступно.** Только оплаченным каналам или всем; публичный API отдаёт неоплаченный канал с кодом 402. Решить до сборки.
4. **Что отдавать на домене после выключения.** Сейчас план - 404 и снятие маршрута. Альтернатива - 301 на поддомен, пока CNAME смотрит на SeoMeow, чтобы не терять переходы; это «след», зато автор не теряет трафик. Решение команды.
5. **Переменная окружения раньше кода.** Если добавить `custom-domain` в `SEOMEOW_EXTENSIONS_AVAILABLE` до D1-D4, кабинет покажет рабочий переключатель, а ничего не произойдёт. Добавлять id только вместе с ними.
6. **Потребители `baseLink`.** sitemapper, indexnow, rss, post-bot и ИИ-промпты читают `baseLink` по-разному (из события, из API, из кэша). Нужен проход по каждому: кэш должен обновляться по `channel-updated`.
7. **Оценка объёма:** D1-D2 (backend) - 3-4 дня, D3 (край) - 1-2 дня после решения, D4 (блог и кабинет) - 2 дня, D5-D6 - по полдня, плюс ревью безопасности. Оценка агента, командой не проверена.

## Дорожная карта

1. Решения команды: край сети (риск 1), кому доступно (риск 3), что отдавать после выключения (риск 4).
2. Задачи SDK 1-3 и MCP 4-5 в открытом репозитории: нормализация домена, текст записи, проверка DNS снаружи; авторы готовятся заранее.
3. D1, D2 за флагом; D3 на стенде с Pebble; тестовый канал команды с тестовым доменом.
4. D4, D5, D6: 301, кабинет, бот, индекс карт сайтов. `custom-domain` в `SEOMEOW_EXTENSIONS_AVAILABLE` на тестовом канале, статус `beta`.
5. Корневые домены и `www`; несколько доменов на канал (зеркала с 301).

### Декомпозиция для команды (закрытые репозитории)

| # | Репозиторий | Что | Флаг | Готово, когда |
|---|---|---|---|---|
| D1 | backend | модуль `channel/custom-domain`: таблица, нормализация, проверка CNAME через резолвер, статусы, фоновые проверки, API кабинета, «Удалить данные» | `seomeow.custom-domain.enabled=false` + id не в `available` | тесты A1-A6, A8, A9, A12-A14 |
| D2 | backend | `findInfoByDomain` по полю, `ChannelInfo.customDomain`, `subdomainLink`, `baseLink`, HTTPS-проверка, `channel-updated`, внутренний API для края с сервисным токеном | тот же | тесты A7, A10, A11, A15 |
| D3 | край сети | маршрут и сертификат HTTP-01 для доменов из внутреннего API, пути как у `*.seomeow.com` | провайдер не подключён | стенд C1, C2 |
| D4 | blogs | 301 с поддомена, исключённые пути, кабинет на поддомене, HSTS, `/.well-known/seomeow-domain`, карточка со всеми состояниями | `EXTENSIONS_RENDER=1`, `NEXT_PUBLIC_EXTENSIONS_API=1` | тесты B1-B8 |
| D5 | post-bot | уведомления о `active` и `lost` | `EXTENSIONS_SYNC_ENABLED` | тест E1 |
| D6 | landing-server, indexnow | индекс карт сайтов без блогов со своим доменом; проверка IndexNow на новом хосте | поле `customDomain` необязательное: без него как раньше | тесты D1, D2 |
| D7 | seomeow-open | статус `beta`, шаги «Как подключить» по факту, промпт ИИ-чата с проверкой, этот документ | - | тесты витрины |

## Задачи для контрибьюторов

Все задачи - в открытом репозитории, без доступа к закрытым частям. Перед PR: `npm run typecheck && npm test && npm run check:emoji`, коммит с `git commit -s`. В тестах и фикстурах только вымышленные домены (`example.com`, `example.net`, `пример.рф`) и каналы.

1. **SDK: нормализация и проверка домена.**
   Готово, когда: в `packages/sdk/src/domain.ts` есть `normalizeBlogDomain(input)`, экспорт из `index.ts`: убирает пробелы и точку в конце, переводит в нижний регистр и punycode (`пример.рф` -> `xn--e1afmkfd.xn--p1ai`), возвращает `{ ok: true, host }` или `{ ok: false, reason }` с причинами `has_scheme`, `has_path`, `has_port`, `ip_address`, `seomeow_domain`, `root_domain`, `invalid`; корневой домен определяется по Public Suffix List (`example.co.uk` - корень, `blog.example.co.uk` - нет; список - зависимостью или снимком с датой); тест `packages/sdk/test/domain.test.ts` на все причины и на A1-A2 из приёмочных тестов.
2. **SDK: текст записи DNS.**
   Готово, когда: `customDomainRecord(host, channel)` возвращает `{ type: "CNAME", name, value: "<поддомен>.seomeow.com" }`, где поддомен канала - как `convertTgChannelToSubdomain` в backend (`My_Shop` -> `my-shop`); `name` относительный для популярных панелей (`blog` для `blog.example.com`) и полный; тест на `_`, регистр и многоуровневые домены.
3. **SDK: разбор ответа DNS.**
   Готово, когда: `classifyCnameAnswer(answers, expected)` по ответу DNS-over-HTTPS в формате JSON (`application/dns-json`) возвращает `ok`, `cname_missing`, `cname_other_target` или `cloudflare_proxied` (A-записи из диапазонов Cloudflare без CNAME; диапазоны - снимком с датой и ссылкой на cloudflare.com/ips); тест на фикстурах ответов, без сети.
4. **MCP: тул `check_custom_domain`.**
   Готово, когда: в `packages/mcp/src/server.ts` есть тул только для чтения: принимает домен и канал, нормализует (задача 1), спрашивает CNAME у фиксированного DoH-резолвера (`https://cloudflare-dns.com/dns-query`, без адресов от пользователя), отвечает понятным текстом, что исправить (задачи 2-3); тесты на подменённом `fetch`; в описании тула сказано, что расширение ещё не вышло и проверка только подсказывает.
5. **MCP: свой домен в разрешённых хостах без ручной настройки.**
   Готово, когда: `guard.ts` при хосте вне `*.seomeow.com` и вне `SEOMEOW_MCP_ALLOWED_HOSTS` подсказывает в ошибке адрес поддомена канала, если пользователь назвал канал; тест; поведение для `*.seomeow.com` не меняется.
6. **Виджет `embed`: ссылки от `baseLink`.**
   Готово, когда: тест в `packages/embed/test/feed.test.ts` фиксирует, что при `baseLink = https://blog.example.com` из `/api/v1/channel` ссылки на посты и на блог ведут на этот домен, а запросы к API остаются на поддомене, с которого виджет загружен.
7. **Инструкции по DNS-провайдерам.**
   Готово, когда: в этом документе есть раздел «Как добавить запись» для Cloudflare (с выключенным проксированием), REG.RU, Timeweb и Beget: где в панели, что вписать в «Имя» и «Значение», сколько ждать; каждая инструкция проверена по документации провайдера со ссылкой и датой.
8. **Английская версия этого документа.**
   Готово, когда: есть `docs/extensions/custom-domain.en.md` с теми же разделами, ссылка на неё в начале русской версии, тест «each doc has the summary block…» проходит для обоих файлов.
