# SeoMeow Open

> **Что:** открытая часть SeoMeow: каталог расширений, SDK, MCP-сервер, виджет «канал на вашем сайте» и шаблон расширения.
> **Дата:** 2026-11-30, фаза 0 (только чтение публичного API, ядро SeoMeow не меняется).
> **Главное:**
> - SeoMeow превращает Telegram-канал в блог с SEO. Этот репозиторий даёт разработчикам и ИИ-агентам доступ к публичным данным канала и способ добавить своё расширение.
> - Расширение работает как внешний сервис или виджет через публичный API. Чужой код в ядре SeoMeow не исполняется.
> - Добавить расширение в каталог = pull request с файлом `registry/extensions/<id>/extension.yaml`.

[English version](README.en.md)

## Что внутри

| Путь | Что это |
|---|---|
| `registry/` | каталог расширений: JSON Schema манифеста, манифесты, валидатор, сборка `registry/index.json` |
| `packages/sdk` | `@seomeow/sdk`: типизированный клиент публичного API (`/api/v1`), типы манифеста, проверка подписи вебхука |
| `packages/embed` | `@seomeow/embed`: лента канала на любом сайте (`<seomeow-feed>`, `<script>`, iframe) |
| `packages/mcp` | `@seomeow/mcp`: MCP-сервер для Claude, Cursor и других агентов (stdio) |
| `packages/create-extension` | `npx create-seomeow-extension <id>`: проект расширения одной командой |
| `templates/extension` | шаблон расширения: манифест и минимальный сервис на Node |
| `site/` | витрина маркетплейса: каталог, страницы расширений, «Сделать своё» (`npm run site:build`); адрес после деплоя: https://extensions.seomeow.com (не утверждён) |
| `docs/` | инструкции: эмбед, MCP, как сделать расширение |

## Публичный API

У каждого канала есть блог на поддомене `https://<канал>.seomeow.com`. Имя поддомена — имя канала в Telegram в нижнем регистре, `_` заменяется на `-` (`Alexandr_Palchikov` → `alexandr-palchikov`). Публичное API блога доступно без ключа, CORS `*`:

```bash
curl https://alexandr-palchikov.seomeow.com/api/v1/channel
curl "https://alexandr-palchikov.seomeow.com/api/v1/posts?page=0&size=5"
```

Пути картинок (`/cdn/...`) считаются от адреса блога. Страница поста: `https://<канал>.seomeow.com/post/<slug>`.

## Быстрый старт

```bash
npm install
npm run build
npm test
```

- Лента канала на сайте: [docs/embed.md](docs/embed.md)
- MCP-сервер в Claude Code, Claude Desktop, Cursor: [docs/mcp.md](docs/mcp.md)
- Своё расширение за 15 минут: [templates/extension/README.md](templates/extension/README.md) или одной командой `npx create-seomeow-extension <id>`
- Дизайн-система витрины (токены, компоненты, правила доступности): [docs/design-system.md](docs/design-system.md)
- Витрина маркетплейса: `npm run site:build`, затем `python3 -m http.server 8787` и http://127.0.0.1:8787/site/
- С чего начать контрибьютору (с ИИ-агентом): [docs/oss/START-HERE.md](docs/oss/START-HERE.md); все расширения со статусом и документами: [docs/extensions/README.md](docs/extensions/README.md)
- Для ИИ-агентов: [AGENTS.md](AGENTS.md); для веб-чатов с ИИ: [site/llms.txt](site/llms.txt)

## Как устроены расширения

- **builtin** — модули самого SeoMeow (RSS, индексация, sitemap…). Описаны тем же манифестом, чтобы каталог показывал их рядом со сторонними.
- **service** — внешний сервис разработчика. Сейчас читает публичное API; позже получит ключ со scope на канал и вебхуки о событиях (подпись `X-SeoMeow-Signature`, HMAC-SHA256).
- **widget** — виджет на сайте владельца канала.

Статус в каталоге честный: `stable` — работает, `beta` — работает с ограничениями, `planned` — в планах.

## Участие

См. [CONTRIBUTING.md](CONTRIBUTING.md). Вклад принимаем по DCO (`git commit -s`). Уязвимости — по [SECURITY.md](SECURITY.md), не в открытых issues.

## Лицензия

[Apache-2.0](LICENSE).
