# Блок на блоге SeoMeow за минуту

> **Что:** стартовый проект блоков для страниц блога SeoMeow: «Подписаться на канал» с живым числом подписчиков, «Похожие посты» по тегам и форма заявки. Открывается в браузере без установки, показывает настоящий публичный блог с твоими блоками в слотах и разворачивается одной кнопкой на Cloudflare Workers или Vercel.
> **Дата:** 2026-12-01.
> **Главное:** блок всегда живёт в изолированном iframe с другого домена (контракт [RFC 0002](../../docs/rfc/0002-developer-mode-and-runtime.md)): он не видит ни кабинет, ни данные читателей, ни другие каналы. У проекта нет зависимостей, `npm run dev` сразу показывает живой блог. На блоге канала блоки появятся, когда команда SeoMeow включит слоты; до этого они работают в песочнице и на твоём сервисе.

English summary: a zero-dependency starter for SeoMeow blog blocks. `npm run dev` shows a real public SeoMeow blog post with your blocks in the slots, each block in a sandboxed iframe served from another origin, with hot reload. The same code deploys as a Cloudflare Worker or a Vercel function that serves the block documents with a strict CSP. Links: [open in StackBlitz](https://stackblitz.com/github/seo-meow/seomeow-open/tree/feat/phase-0/templates/block-starter?file=src%2Fblocks%2Fsubscribe.js), [deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fseo-meow%2Fseomeow-open%2Ftree%2Ffeat%2Fphase-0%2Ftemplates%2Fblock-starter), [deploy with Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fseo-meow%2Fseomeow-open%2Ftree%2Ffeat%2Fphase-0%2Ftemplates%2Fblock-starter&project-name=seomeow-blocks&env=SEOMEOW_CHANNEL&envDescription=Telegram%20username%20of%20your%20channel).

## За 60 секунд

| Шаг | Что нажать | Что увидишь |
|---|---|---|
| 1 | [Открыть в StackBlitz](https://stackblitz.com/github/seo-meow/seomeow-open/tree/feat/phase-0/templates/block-starter?file=src%2Fblocks%2Fsubscribe.js) | редактор с `src/blocks/subscribe.js` и превью: настоящий пост публичного блога SeoMeow, сверху полоса «Песочница разработчика. Это не сайт канала» |
| 2 | ничего | в слотах уже стоят три блока: подписка в шапке, похожие посты и форма заявки под постом; каждый в рамке с подписью слота |
| 3 | поменяй текст кнопки в `subscribe.js` и сохрани | блок перезагрузится сам, страница блога останется на месте |
| 4 | в полосе сверху впиши свой канал (`?channel=имя_канала`) | твой публичный блог с теми же блоками |
| 5 | [Развернуть на Cloudflare](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fseo-meow%2Fseomeow-open%2Ftree%2Ffeat%2Fphase-0%2Ftemplates%2Fblock-starter) или [на Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fseo-meow%2Fseomeow-open%2Ftree%2Ffeat%2Fphase-0%2Ftemplates%2Fblock-starter&project-name=seomeow-blocks&env=SEOMEOW_CHANNEL&envDescription=Telegram%20username%20of%20your%20channel) | свой сервис блоков по адресу `https://<имя>.workers.dev` или `https://<имя>.vercel.app`; впиши свой канал в `SEOMEOW_CHANNEL` (Vercel спросит сам, на Cloudflare - в переменных проекта), без него сервис отвечает `503` и не обслуживает ни один канал |

Время на шагах - цель, а не замер. Если StackBlitz завис на «Cloning repo from GitHub», обнови страницу. Если не открылся совсем (старый браузер, блокировка сторонних cookies), работает тот же путь локально, ниже.

## Локально

Нужен Node 20.19 или новее. Зависимостей нет, `npm install` не нужен.

```bash
git clone https://github.com/seo-meow/seomeow-open.git
cd seomeow-open/templates/block-starter
npm run dev                                   # http://localhost:4300, живой демо-канал
npm run dev -- --channel <имя_канала>         # любой публичный канал SeoMeow
npm run dev -- --post <slug>                  # конкретный пост
npm run dev:offline                           # без сети: выдуманный демо-канал из fixtures/demo.js
npm test                                      # тесты контракта фрейма, SSRF, CSP, блоков, dev-сервера
```

Через генератор (после публикации пакетов в npm): `npx create-seomeow-extension my-blocks --template block`. До публикации: `node packages/create-extension/dist/index.js my-blocks --template block` из корня репозитория после `npm run build`. Команда `seomeow dev` - это `bin/seomeow.js` этого проекта: `node bin/seomeow.js dev --fixtures`.

```mermaid
flowchart LR
  E[src/blocks/*.js] -->|сохранение| S[dev-сервер перезапускается]
  S --> P["превью localhost:4300: публичный блог из API"]
  S --> B["сервис блоков 127.0.0.1:4301"]
  P -->|"iframe sandbox без allow-same-origin"| B
  B -->|публичный API| A["https://канал.seomeow.com/api/v1"]
  B -->|"seomeow:resize, только высота"| P
```

## Как устроено

| Путь | Что |
|---|---|
| `src/blocks/*.js` | блоки: `load()` берёт данные из публичного API на сервере, `render()` отдаёт экранированный HTML, `css` и `script` попадают в документ фрейма с nonce |
| `src/blocks/index.js` | список блоков сервиса |
| `src/app.js` | один обработчик `Request -> Response` для Worker, Vercel и dev-сервера |
| `src/lib/frame-contract.js` | атрибуты `sandbox`, слоты и пределы высоты, протокол `seomeow:resize` |
| `src/lib/safe-fetch.js` | защита от SSRF для всех запросов сервиса |
| `src/lib/headers.js` | CSP документа блока и заголовки JSON |
| `src/worker.js`, `wrangler.jsonc` | Cloudflare Workers |
| `api/handler.js`, `vercel.json` | функция Vercel |
| `dev/` | превью и `seomeow dev`: два порта, горячая перезагрузка |
| `fixtures/demo.js` | данные для офлайн-режима и тестов |

Адреса сервиса:

| Метод и путь | Что отдаёт |
|---|---|
| `GET /block/<id>?channel=&post=&slot=&lang=&theme=` | документ блока для iframe |
| `POST /block/<id>?...` | отправка формы изнутри фрейма |
| `GET /block?slot=&channel=&post=` | контракт RFC 0002: `{ "mode": "frame", "min_height": 96, "frame_url": "..." }` |
| `GET /api/blocks` | список блоков |
| `GET /.well-known/seomeow-extension.yaml` | манифест для будущего «Добавить по ссылке» |
| `GET /health` | проверка живости |

Свой блок: скопируй `subscribe.js`, поменяй `id`, добавь в `src/blocks/index.js`, сохрани. Превью покажет его в списке блоков полосы «Блоки в слотах».

## Безопасность

- **Изоляция.** Страница ставит блок только так: `<iframe sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox" allow="" referrerpolicy="no-referrer">` с другого происхождения. Без `allow-same-origin` у документа блока нет доступа к хранилищу, cookies и DOM страницы; без `allow-top-navigation*` блок не уводит читателя; без `allow-modals` нет `alert`. В dev разные порты и разные имена (`localhost` и `127.0.0.1`) дают другое происхождение и другой сайт. В StackBlitz порты обслуживает service worker WebContainer, а фрейм без `allow-same-origin` до него не доходит, поэтому только там (и только в превью разработчика) элемент фрейма получает `allow-same-origin` (`dev/frame-mode.js`); сам документ блока всё равно остаётся с непрозрачным происхождением: сервис блоков отдаёт его с `Content-Security-Policy: sandbox` без `allow-same-origin`, а превью принимает размер только от происхождения `null`. На блоге так не бывает.
- **Высота.** Страница принимает от фрейма только `{ type: "seomeow:resize", height }`, только от окна этого фрейма, только с непрозрачным происхождением `null` и обрезает высоту до 0-1200 px (шапка до 120 px). Других сообщений нет, данные во фрейм не передаются.
- **CSP документа блока.** `default-src 'none'`, скрипты и стили только с nonce, картинки только с блога канала, `connect-src` и `form-action` только к своему сервису, `frame-ancestors https://*.seomeow.com` (в dev - локальное превью и StackBlitz), директива `sandbox` на случай прямого открытия адреса.
- **SSRF.** Сервис ходит только на `https://<канал>.seomeow.com` (и домены из `SEOMEOW_ALLOWED_HOSTS`), только https и порт 443, без логина в адресе. Адреса из частных, loopback, link-local, CGNAT и metadata-диапазонов запрещены в любой записи (`2130706433`, `[::ffff:127.0.0.1]` и т.д.). Редиректы - не больше 3, каждый проходит те же проверки. Лимиты: 5 секунд и 1 МБ. В Node имя резолвится один раз внутри соединения и все адреса проверяются до подключения. На Cloudflare Workers и Vercel имя резолвит платформа: там защищает список разрешённых хостов (`*.seomeow.com` и `SEOMEOW_ALLOWED_HOSTS`), привязки к адресу нет.
- **Канал.** Развёрнутый сервис отвечает только для каналов из `SEOMEOW_CHANNEL` (через запятую), на чужой канал - `403`. Пока переменная пустая (так в `wrangler.jsonc` по умолчанию), сервис не обслуживает ни один канал и на запрос блока отвечает `503` с подсказкой, что заполнить. Значение `*` - осознанный выбор отвечать любому каналу `*.seomeow.com` (это публичные данные).
- **Заявки.** Это персональные данные: форма просит согласие, в dev пишет в `.data/leads.jsonl` (в git не попадает), на Cloudflare - в KV `LEADS` со сроком 90 дней. Без настроенного хранилища форма честно пишет, что заявка не сохранена. Никуда дальше заявки не уходят.

## Развернуть

| Где | Как | Что настроить |
|---|---|---|
| Cloudflare Workers | кнопка выше или `npm run deploy:cloudflare` (нужен вход `npx wrangler login`) | `SEOMEOW_CHANNEL` в `wrangler.jsonc` или в панели; для заявок KV с привязкой `LEADS` |
| Vercel | кнопка выше: импорт папки `templates/block-starter` | переменная `SEOMEOW_CHANNEL`; хранилище заявок подключается в `src/lib/stores.js` |

Проверка сборки без развёртывания: `npm run build` (рендерит каждый блок в каждом слоте и проверяет заголовки) и `npx wrangler@4 deploy --dry-run --outdir /tmp/worker`.

После развёртывания у сервиса есть адрес манифеста `https://<сервис>/.well-known/seomeow-extension.yaml`. Кнопка «Добавить на мой канал по ссылке» в кабинете появится вместе с этапом 2 RFC 0002; в каталог расширение попадает как обычно, через PR в `registry/` и ревью.

## Что работает сегодня и чего ещё нет

| Что | Состояние |
|---|---|
| превью живого блога, три блока, горячая перезагрузка, офлайн-режим | работает локально (`npm run dev`) |
| StackBlitz по ссылке | должно работать из публичной ветки; запуск в StackBlitz проверяй сам по ссылке выше |
| сборка Worker и локальный `wrangler dev` | проверены локально; развёртывание в аккаунт Cloudflare не проверялось |
| функция Vercel | покрыта тестами обработчика; `vercel build` и развёртывание не проверялись |
| блоки на настоящем блоге канала | нет: нужны слоты в ядре (этапы 1-2 RFC 0002, решение команды SeoMeow) |
