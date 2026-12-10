# С чего начать: вклад в SeoMeow Open вместе с ИИ-агентом

> **Что:** путь для внешнего разработчика, который работает с Claude Code, Cursor или Codex: склонировать репозиторий, подключить MCP-сервер, создать своё расширение или свою версию готового, найти документ нужного расширения, пройти правила и ревью, получить метку «Проверено» и рассказать о работе в сообществе.
> **Дата:** 2026-12-01.
> **Быстрее всего:** [свой блок на настоящем блоге SeoMeow за минуту](#за-60-секунд-свой-блок-на-настоящем-блоге) - в браузере, без установки.
> **Главное:** код расширения живёт у автора и работает через публичный API, ядро SeoMeow закрыто и чужой код не исполняет. В этот репозиторий попадают манифест, витрина, SDK, MCP, виджет, шаблон и документы. Перед PR должны пройти `npm run typecheck && npm run registry:validate && npm test && npm run check:emoji`, каждый коммит подписан `git commit -s`. Список всех 18 расширений со статусом и документами: [Расширения: статус и документы](../extensions/README.md).

English summary: the fastest path is the block starter: open it in StackBlitz (nothing to install) and see your block on a real public SeoMeow blog within a minute, then deploy it to Cloudflare Workers or Vercel. The full path: clone, `npm install && npm run build`, connect the local MCP server to your agent, start with `create-seomeow-extension` (or `--from <id>` for your own version of a catalog extension), read the extension's doc, follow the rules in [AGENTS.md](../../AGENTS.md), open a signed-off PR. After review your extension is in the catalog with the verified badge.

## За 60 секунд: свой блок на настоящем блоге

Ничего не ставить и не клонировать. Время на шагах - цель, а не замер.

| Секунды | Что нажать | Что увидишь |
|---|---|---|
| 0-10 | [Открыть стартовый проект в StackBlitz](https://stackblitz.com/github/seo-meow/seomeow-open/tree/feat/phase-0/templates/block-starter?file=src%2Fblocks%2Fsubscribe.js) | редактор и превью: настоящий пост публичного блога SeoMeow с полосой «Песочница разработчика» |
| 10-25 | ничего | в слотах уже стоят «Подписаться на канал» с живым числом подписчиков, «Похожие посты» и форма заявки |
| 25-45 | поменяй текст в `src/blocks/subscribe.js` и сохрани | блок перезагрузится сам |
| 45-55 | впиши свой канал в полосе сверху | твой блог с твоим блоком |
| 55-60 | [Cloudflare Workers](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fseo-meow%2Fseomeow-open%2Ftree%2Ffeat%2Fphase-0%2Ftemplates%2Fblock-starter) или [Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fseo-meow%2Fseomeow-open%2Ftree%2Ffeat%2Fphase-0%2Ftemplates%2Fblock-starter&project-name=seomeow-blocks&env=SEOMEOW_CHANNEL&envDescription=Telegram%20username%20of%20your%20channel) | свой сервис блоков одной кнопкой; впиши свой канал в `SEOMEOW_CHANNEL`, без него сервис отвечает `503` |

Проверено в StackBlitz 01.12.2026: в режиме одного происхождения (так StackBlitz запускает стартер теперь) три блока рисуются во фреймах (браузер Orca на Chromium); отправка формы через мост песочницы проверена локально с `--single-origin`. Раньше, в варианте с двумя портами, в Chrome 158 headless проверялись три блока, отправка формы и перезагрузка блока после сохранения. Первое открытие может зависнуть на «Cloning repo from GitHub»: обнови страницу, превью с блоками открывается примерно за 10 секунд. Обычный Chrome, Safari и Firefox с StackBlitz не проверялись.

Тот же путь локально, без зависимостей: `cd templates/block-starter && npm run dev` (живой блог на `http://localhost:4300`), `npm run dev:offline` без сети. Блок всегда в изолированном iframe с другого домена: он не видит ни кабинет, ни читателей, ни другие каналы. На блоге канала блоки появятся, когда команда SeoMeow включит слоты ([RFC 0002](../rfc/0002-developer-mode-and-runtime.md)). Всё о стартовом проекте: [Блок на блоге за минуту](../../templates/block-starter/README.md).

## С ИИ за 2 минуты

ИИ-ассистент сразу знает контракт блока и правила безопасности: они лежат в стартере в [AGENTS.md](../../templates/block-starter/AGENTS.md) (его читают bolt.new, Codex и Cursor), `CLAUDE.md` (Claude Code), `.cursor/rules/seomeow-block.mdc` (Cursor) и `.bolt/prompt`. Время - цель, а не замер.

| Путь | Что сделать | Что получится |
|---|---|---|
| bolt.new в браузере | [Открыть с ИИ в bolt.new](https://bolt.new/~/github.com/seo-meow/seomeow-open/tree/feat/phase-0/templates/block-starter) (или в [StackBlitz](https://stackblitz.com/github/seo-meow/seomeow-open/tree/feat/phase-0/templates/block-starter?file=src%2Fblocks%2Fsubscribe.js) кнопка «Open in bolt.new» слева), войти в bolt.new, вставить запрос в чат | bolt.new правит `src/blocks/` и показывает превью с блоками |
| Cursor или Claude Code локально | `git clone https://github.com/seo-meow/seomeow-open.git`, открыть папку `templates/block-starter`, `npm run dev`, написать запрос агенту | агент пишет блок по `AGENTS.md`, превью на `http://localhost:4300` перезагружается само |
| ChatGPT или Claude в чате | на витрине «Создать расширение» нажать «Скопировать промпт для ИИ-чата», вставить в чат вместе с запросом | готовый файл блока: вставь его в `src/blocks/` и добавь в `src/blocks/index.js` |

Готовые запросы есть в самой песочнице: кнопка «Попросить ИИ» в полосе сверху. Например:

```text
Сделай блок "Лучшие посты месяца" для боковой колонки (sidebar): до 5 постов канала за последние 30 дней со ссылками, добавь его в src/blocks/index.js.
```

Что получится: новый файл `src/blocks/<id>.js` на `defineBlock`, строка в `src/blocks/index.js`, блок в слоте `sidebar` (отметь его в «Блоки в слотах»). Проверка: `npm test` и «Показать слоты». В публичном API нет числа просмотров, поэтому «лучшие» - это свежие или по тегу; ИИ знает это из `AGENTS.md`.

bolt.new открывает папку стартера по ссылке без входа (проверено 01.12.2026); чат и запуск в bolt.new идут под твоим аккаунтом bolt.new.

## Что сегодня есть и чего ещё нет

Честно, на 01.12.2026:

| Что | Состояние |
|---|---|
| Репозиторий `seo-meow/seomeow-open` | публичный: клонировать, открывать issue и PR может любой. Ядро SeoMeow приватное, здесь его нет |
| Пакеты npm (`create-seomeow-extension`, `@seomeow/mcp`, `@seomeow/sdk`, `@seomeow/embed`) | не опубликованы: `npx create-seomeow-extension` и `npx -y @seomeow/mcp` пока отвечают 404. Используйте сборку из репозитория (команды ниже) |
| Витрина расширений | собирается и открывается локально; публичный адрес не запущен |
| Стартовый проект блоков `templates/block-starter` | превью живого блога, три блока, горячая перезагрузка, офлайн-режим и сборка Worker проверены локально; блоки на настоящем блоге канала ждут слотов в ядре (RFC 0002) |
| Встроенные расширения | 5 работают в продакшене (sitemap, llms-txt, ads-erid, indexnow, youtube-transcript), 13 в beta с кодом на ревью и за флагами, запланированных без кода нет. Статусы в каталоге: stable 5, beta 13, planned 0. Подробно: [Расширения: статус и документы](../extensions/README.md) |
| Группа сообщества | ссылки пока нет, кнопка «Рассказать в сообществе» на витрине показывает «скоро» |
| Форма «Обратная связь и идеи» на странице расширения | свёрстана и проверена тестами; отправка заработает, когда команда выкатит приёмник в backend |

```mermaid
flowchart LR
  A[git clone и npm install] --> B[MCP в агенте]
  B --> C{Что делаем}
  C -->|своё расширение| D[create-seomeow-extension my-ext]
  C -->|своя версия готового| E[create-seomeow-extension --from id]
  C -->|правка открытой части| F[задача из документа расширения]
  D --> G[манифест в registry/extensions]
  E --> G
  F --> H[тест и правка в репозитории]
  G --> I[проверки и git commit -s]
  H --> I
  I --> J[PR, CI, ревью команды]
  J --> K[в каталоге с меткой Проверено]
  K --> L[рассказать в сообществе]
```

## 1. Склонировать и проверить (10 минут)

Нужен Node 20.19 или новее и git.

```bash
git clone https://github.com/seo-meow/seomeow-open.git
cd seomeow-open
npm install
npm run build                 # sdk, embed, mcp, create-extension
npm run typecheck
npm run registry:validate
npm test                      # vitest по всем пакетам, реестру и витрине + тесты шаблона
npm run check:emoji
npm run site:build            # витрина и документы в site/dist
python3 -m http.server 8787   # витрина: http://127.0.0.1:8787/site/
```

Если всё зелёное, окружение готово. Документы вроде этого витрина собирает в страницы `site/dist/docs/<slug>.html`, ссылка «Документация» в шапке ведёт на их список.

## 2. Подключить MCP-сервер к агенту

MCP-сервер даёт агенту каталог расширений, проверку манифеста, создание проекта расширения и чтение публичного блога любого канала. До публикации в npm подключайте локальную сборку; `/abs/path/seomeow-open` замените абсолютным путём к своей копии.

| Агент | Команда или настройка |
|---|---|
| Claude Code | `claude mcp add seomeow -- node /abs/path/seomeow-open/packages/mcp/dist/index.js`, проверка: `claude mcp list` |
| Cursor | `~/.cursor/mcp.json` или `.cursor/mcp.json`: `{"mcpServers": {"seomeow": {"command": "node", "args": ["/abs/path/seomeow-open/packages/mcp/dist/index.js"]}}}` |
| Codex | `codex mcp add seomeow -- node /abs/path/seomeow-open/packages/mcp/dist/index.js` |

Проверка без агента: `node packages/mcp/scripts/live-smoke.mjs Alexandr_Palchikov` вызывает все тулы на живом канале. Все тулы, ограничения и примеры запросов: [MCP-сервер](../mcp.md).

## 3. Дать агенту контекст

Правила для агентов собраны в одном файле: [AGENTS.md](../../AGENTS.md). Codex и Cursor читают `AGENTS.md` из корня, Claude Code читает `CLAUDE.md`, который отсылает к `AGENTS.md`. Если агент не подхватил файл сам, начните с него.

Первое сообщение агенту можно взять готовым:

```text
Прочитай AGENTS.md, docs/oss/START-HERE.md и docs/extensions/README.md в этом репозитории.
Задача: <одна задача, например «задача 3 из docs/extensions/rss.md»>.
Перед правкой покажи план и какие тесты добавишь. Готово, когда проходят
npm run typecheck && npm run registry:validate && npm test && npm run check:emoji,
а критерий «Готово, когда» из документа расширения выполнен.
Коммить с git commit -s. Эмодзи нигде не ставь.
```

## 4. Выбрать, чем заняться

Три вида работы, от простого к сложному.

1. **Правка открытой части встроенного расширения.** У каждого из 18 расширений есть документ `docs/extensions/<id>.md` с разделом «Задачи для контрибьюторов»: всего больше ста задач, у каждой критерий «Готово, когда». Задачи не требуют доступа к ядру: манифест, витрина, SDK, MCP, виджет, примеры, тесты. Список документов со статусами: [Расширения: статус и документы](../extensions/README.md).
2. **Своё расширение.** Свой сервис или виджет, который читает публичный API блога, и манифест в каталоге. Пошагово: [Расширение за 15 минут](../../templates/extension/README.md).
3. **Своя версия готового расширения.** Например, RSS только по одному тегу. Пошагово: [Как выпустить свою версию для других](../publish-your-version.md).

Что внешний разработчик может и не может трогать:

| Можно в этом репозитории | Только команда SeoMeow (приватные репозитории) |
|---|---|
| манифесты `registry/extensions/<id>/extension.yaml` и схему | backend: хранение установок, включение по каналу, внутренний API |
| витрину `site/`, иконки и картинки расширений | кабинет и блог (blogs), бот (post-bot) |
| SDK `packages/sdk`, MCP `packages/mcp`, виджет `packages/embed` | сервисы встроенных расширений: rss, indexnow, transcript, tg-to-max-bot, is-ai-ready |
| шаблон `templates/extension` и генератор `packages/create-extension` | флаги, выкладка, секреты |
| документы `docs/`, примеры `examples/` | |

Нужна правка в ядре: опишите её в форме обратной связи на странице расширения или (после открытия репозитория) в issue, команда возьмёт её к себе.

## 5. Создать расширение или свою версию

До публикации в npm генератор запускается из сборки (после `npm run build` в корне):

```bash
node packages/create-extension/dist/index.js my-ext --github ваш-логин             # новое расширение
node packages/create-extension/dist/index.js --from rss --github ваш-логин         # своя версия: папка my-rss, forked_from: rss
```

После публикации то же самое: `npx create-seomeow-extension my-ext` и `npx create-seomeow-extension --from rss`. Через агента: тул MCP `scaffold_extension`, для своей версии с параметром `from_id`.

Генератор создаёт папку с манифестом, сервисом на Node с проверкой подписи вебхуков, `.env` со случайным секретом и тестами. Дальше:

```bash
cd my-ext
npm start                            # http://localhost:3000
npm run send-test-event -- 42-test   # во втором терминале, ответ 200
```

В каталог попадает только манифест: положите его в `registry/extensions/<id>/extension.yaml` (папка = `id`), затем `npm run registry:validate && npm run registry:build` и закоммитьте обновлённый `registry/index.json`. Иконка по желанию: `site/assets/icons/<id>.svg`, 24px, линия. Все поля манифеста и опции генератора: [create-seomeow-extension](../../packages/create-extension/README.md).

## 6. Правила

Почти всё проверяет CI, поэтому нарушение видно до ревью.

| Правило | Как проверяется |
|---|---|
| Без эмодзи в коде, документах, манифестах и коммитах этого репозитория | `npm run check:emoji`, шаг CI «No emoji» |
| Каждый коммит подписан по DCO: `git commit -s` добавляет `Signed-off-by: Имя <email>` | задача CI `dco` |
| Тексты манифеста (`description`, заголовки и описания настроек) ни к кому не обращаются: без «ты» и «вы». Кабинет говорит «вы», витрина говорит «ты», манифест нейтрален | тест реестра |
| Честный статус: `planned`, пока ничего не работает; `beta`, пока есть известные ограничения; `stable` только для работающего в продакшене. Не выдумывать установки, цены и даты | ревью |
| Только нужные права (`scopes`); события (`events`) требуют права `webhooks` | `npm run registry:validate` |
| Новое поведение приходит с тестом; одна тема - один PR | ревью, `npm test` |
| Интерфейс витрины: цвета, размеры и движение только из `site/tokens.css` | `site/test/design.test.ts`: контраст, сырые цвета, reduced motion, доступные имена. Правила: [Дизайн-система](../design-system.md) |
| Всё из манифеста, что попадает в HTML, экранируется (`esc()`) | тесты витрины |
| Ни трекеров, ни cookies, ни внешних скриптов в `site/` и `packages/embed`; виджет меньше 15 КБ gzip | тесты пакета и витрины |
| Ссылки витрины на документы ведут на собранные страницы, не на GitHub | проверка ссылок в `site/test/platform.test.ts` |
| Документ встроенного расширения `docs/extensions/<id>.md` содержит сводку, схему Mermaid и обязательные разделы, а строка о нём есть в [таблице расширений](../extensions/README.md) | `site/test/platform.test.ts` |
| В `contributors` и в `by` истории обновлений - все, у кого есть коммиты в репозиториях seo-meow этого расширения (этот репозиторий и сервис расширения), из команды или снаружи; не указываются авторы сторонних открытых проектов, из которых взят код или шаблон, их коммиты до импорта в seo-meow и боты. Каждый логин есть в `registry/contributors.json` с источником | `registry/test/registry.test.ts` |
| Бренд в репозитории - только SeoMeow; секреты не коммитятся | ревью |

Подробнее для людей: [Участие в проекте](../../CONTRIBUTING.md). Уязвимость не публикуйте в issue: [Безопасность](../../SECURITY.md).

## 7. PR, ревью и метка «Проверено»

1. Форк, ветка, коммиты с `git commit -s`, PR в `main`.
2. CI запускает проверку типов, `check:emoji`, валидацию и актуальность `registry/index.json`, сборку, все тесты на Node 20 и 22 и проверку `Signed-off-by` у каждого коммита. PR, который трогает выпуск пакетов или образ витрины, дополнительно проходит пробный выпуск без публикации.
3. Команда SeoMeow смотрит описание, права, адреса и то, что сервис делает с данными канала. Чужой код в ядре не исполняется, поэтому ревью касается манифеста и поведения сервиса снаружи. Для своей версии CI ещё проверяет, что `forked_from` указывает на расширение из каталога.
4. После мёржа расширение появляется в каталоге с меткой «Проверено» (значок у названия), автором и аватаром с GitHub (`author.github`). Встроенные расширения подписаны «от SeoMeow», расширения сообщества - «проверено командой SeoMeow». Своя версия видна ещё и в блоке «Версии от сообщества» на странице исходного расширения.

Ваш логин появляется в «Контрибьюторах» и в истории обновлений встроенного расширения, когда ваш коммит попал в его репозиторий в seo-meow (этот или сервис расширения): логин и источник добавляются в `registry/contributors.json`, затем в манифест.

Отдельного поля `verified` в манифесте нет: метку даёт сам факт, что манифест прошёл ревью и попал в `registry/`.

## 8. Рассказать в сообществе

- Ссылка на страницу расширения в каталоге: `<адрес витрины>/#/ext/<id>`.
- Пост в группу сообщества SeoMeow: что делает расширение, чем отличается от исходного (для своей версии), ссылка на страницу. Кнопка «Рассказать в сообществе» есть на странице расширения; пока группа не открыта, она показывает «скоро».
- Идеи и баги по любому расширению: форма «Обратная связь и идеи» внизу его страницы (текст, ник в Telegram, тип: идея, баг или «хочу участвовать»).

## Куда дальше

- [Расширения: статус и документы](../extensions/README.md): все 18, что работает сегодня, где код, сколько задач.
- [Расширение за 15 минут](../../templates/extension/README.md): подписанные вебхуки, события, манифест.
- [Как выпустить свою версию для других](../publish-your-version.md).
- [MCP-сервер](../mcp.md) и [AGENTS.md](../../AGENTS.md).
- [Документация](../README.md): все документы репозитория.
