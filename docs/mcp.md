# MCP-сервер SeoMeow: `@seomeow/mcp`

> **Что:** MCP-сервер, через который Claude, Cursor и другие агенты читают блог любого канала SeoMeow, смотрят каталог расширений, проверяют манифест, создают проект расширения и получают код виджета.
> **Дата:** 2026-11-30, версия 0.1.0 (фаза 0: только чтение публичного API, ключ не нужен).
> **Главное:** транспорт stdio, запуск `npx -y @seomeow/mcp` (после публикации в npm) или `node <путь>/packages/mcp/dist/index.js` из этого репозитория.

## Тулы

| Тул | Что делает |
|---|---|
| `get_channel` | название, описание, адрес блога, ссылка Telegram, подписчики, аватар |
| `list_posts` | последние посты: заголовок, описание, URL страницы, картинка, теги; фильтр по тегу или «избранные» |
| `get_post` | пост текстом + даты, время чтения, теги, alt картинок, расшифровки YouTube |
| `search_posts` | полнотекстовый поиск по каналу с подсветкой совпадений |
| `list_tags` | теги канала со ссылками на страницы тегов |
| `list_extensions` | каталог расширений; фильтр по категории, статусу, типу, тексту |
| `get_extension` | полный манифест расширения |
| `get_extension_setup` | как включить и настроить расширение для канала: шаги простыми словами, ссылка на кабинет, схема настроек и значения по умолчанию |
| `draft_extension_settings` | проверяет объект настроек по схеме из манифеста, подставляет значения по умолчанию; на канале ничего не меняет |
| `validate_manifest` | проверка `extension.yaml` по схеме, ошибки с путями полей |
| `scaffold_extension` | создаёт проект расширения из шаблона в пустой папке (пишет файлы на диск); `from_id` начинает с расширения из каталога и ставит `forked_from` |
| `embed_snippet` | код виджета «канал на сайте»: script, web component, iframe, Next.js |

Канал задаётся именем из Telegram (`Alexandr_Palchikov`), ссылкой `t.me/...` или адресом блога (`alexandr-palchikov.seomeow.com`).

## Сборка из репозитория (до публикации в npm)

```bash
git clone <адрес репозитория> seomeow-open
cd seomeow-open
npm install
npm run build
# сервер: packages/mcp/dist/index.js
```

Ниже `/abs/path/seomeow-open` — абсолютный путь к вашей копии.

## Claude Code

После публикации в npm:

```bash
claude mcp add seomeow -- npx -y @seomeow/mcp
```

Из локальной сборки:

```bash
claude mcp add seomeow -- node /abs/path/seomeow-open/packages/mcp/dist/index.js
```

Проверка: `claude mcp list` → строка `seomeow` со статусом `Connected`. Дальше в чате: «Покажи последние 3 поста канала Alexandr_Palchikov и найди посты про SeoMeow».

## Claude Desktop

Файл настроек: macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json`.

```json
{
  "mcpServers": {
    "seomeow": {
      "command": "npx",
      "args": ["-y", "@seomeow/mcp"]
    }
  }
}
```

Из локальной сборки:

```json
{
  "mcpServers": {
    "seomeow": {
      "command": "node",
      "args": ["/abs/path/seomeow-open/packages/mcp/dist/index.js"]
    }
  }
}
```

Перезапустите Claude Desktop.

## Cursor

Файл `~/.cursor/mcp.json` (для всех проектов) или `.cursor/mcp.json` в проекте — тот же формат, что у Claude Desktop:

```json
{
  "mcpServers": {
    "seomeow": {
      "command": "npx",
      "args": ["-y", "@seomeow/mcp"]
    }
  }
}
```

Локальная сборка — `"command": "node"`, `"args": ["/abs/path/seomeow-open/packages/mcp/dist/index.js"]`. Статус: Settings → MCP.

## Codex

```bash
codex mcp add seomeow -- npx -y @seomeow/mcp
```

Из локальной сборки: `codex mcp add seomeow -- node /abs/path/seomeow-open/packages/mcp/dist/index.js`.

## Без MCP

`npx create-seomeow-extension <id>` создаёт тот же проект из шаблона: проверенный манифест, `.env` со случайным секретом, зависимости и тесты. См. [packages/create-extension](../packages/create-extension/README.md).

## Проверка без клиента

Скрипт поднимает собранный сервер по stdio и вызывает все тулы на живом канале:

```bash
npm run build
node packages/mcp/scripts/live-smoke.mjs Alexandr_Palchikov
```

## Примеры запросов агенту

- «Какие расширения SeoMeow уже работают, а какие в планах?» → `list_extensions`
- «Сделай расширение post-digest в ~/dev/post-digest» → `scaffold_extension`, затем `validate_manifest`
- «Помоги включить перевод блога на английский и немецкий» → `get_extension_setup`, затем `draft_extension_settings`; настройки владелец сохраняет в кабинете, MCP пока только читает
- «Хочу свою версию RSS» → `scaffold_extension` с `from_id: rss`, дальше по гайду [Как выпустить свою версию](publish-your-version.md)
- «Дай код, чтобы показать 3 последних поста канала Alexandr_Palchikov на сайте на Tilda» → `embed_snippet`
- «О чём писал канал в последнем посте? Дай ссылку» → `list_posts` + `get_post`

## Безопасность

Тулы читают публичные блоги, а текст поста может написать кто угодно, в том числе с указаниями для агента. Поэтому сервер ограничен:

- Тулы канала ходят только на `https://<канал>.seomeow.com`. Адреса вроде `http://localhost`, IP-адресов и чужих доменов отклоняются без запроса; перенаправление за пределы SeoMeow не выполняется.
- Блог на своём домене: перечислите хосты через запятую в переменной окружения `SEOMEOW_MCP_ALLOWED_HOSTS` (точное совпадение, без масок), например `claude mcp add seomeow -e SEOMEOW_MCP_ALLOWED_HOSTS=blog.example.org -- npx -y @seomeow/mcp`.
- `scaffold_extension` пишет только в новую или пустую папку и не пишет в скрытые папки (`.ssh`, `.git`, `.config` и подобные) и в `node_modules`.

## Ограничения фазы 0

- Только публичные данные блога: без ключа, без записи, без статистики. Тулы с ключом (`whoami`, установки, настройки, журнал вебхуков) появятся во второй волне вместе с HTTP-версией сервера.
- `search_posts` работает из Node (поиск принимает GET с JSON-телом).
- Ошибки возвращаются текстом, например: `Could not get the post: Post not found (HTTP 404). Check the channel username ... or the post slug ...`.
