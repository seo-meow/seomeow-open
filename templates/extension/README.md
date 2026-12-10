# Расширение SeoMeow за 15 минут

> **Что:** шаблон расширения: манифест `extension.yaml` и минимальный сервис на Node, который принимает подписанные вебхуки SeoMeow.
> **Дата:** 2026-11-30, фаза 0.
> **Главное:** сервис работает у вас, SeoMeow его не исполняет. Сейчас расширение читает публичное API канала; вебхуки о событиях (`post.changed` и др.) и ключи со scope на канал приходят во второй волне — сервис к ним уже готов.

English summary: an extension template with a manifest and a minimal Node webhook service that verifies SeoMeow signatures. Steps below: create, run, send a test event, describe it in the manifest, submit a PR.

## 0. Что нужно

Node.js 20.19 или новее. Больше ничего: из зависимостей только `@seomeow/sdk`.

## 1. Создать проект (2 минуты)

Через MCP в Claude Code или Cursor (см. `docs/mcp.md`):

> «Создай расширение post-digest в ~/dev/post-digest»

Агент вызовет `scaffold_extension`. Или вручную: скопируйте эту папку, переименуйте `gitignore` в `.gitignore` и замените `my-extension` на id своего расширения.

```bash
cd ~/dev/post-digest
npm install
npm test
```

> Пока `@seomeow/sdk` не опубликован в npm, `scaffold_extension` из локальной сборки репозитория подставляет зависимость `file:<путь>/packages/sdk`.

## 2. Запустить (2 минуты)

```bash
cp .env.example .env      # задайте SEOMEOW_WEBHOOK_SECRET и, по желанию, SEOMEOW_CHANNEL
npm start
```

```
Extension listening on http://localhost:3000
  health:  GET  http://localhost:3000/health
  webhook: POST http://localhost:3000/webhooks/seomeow
```

## 3. Отправить тестовое событие (1 минута)

Во втором терминале:

```bash
npm run send-test-event -- 42-my-post
# 200 {"received":true}
```

Скрипт подписывает событие тем же способом, что SeoMeow: заголовок `X-SeoMeow-Signature: t=<unix>,v1=<hex>`, где `v1 = HMAC-SHA256(secret, "<t>.<тело запроса>")`. Сервис проверяет подпись и окно времени (5 минут) функцией `verifyWebhookSignature` из `@seomeow/sdk` и отвечает:

| Ответ | Когда |
|---|---|
| `200` | подпись верна, `onEvent` отработал |
| `401` | нет подписи, неверная подпись или устаревшая метка времени |
| `500` | `onEvent` упал — SeoMeow повторит доставку |

## 4. Написать логику (5 минут)

Логика — функция `onEvent` в `src/server.js`. Пример уже там: на `post.changed` сервис читает пост через публичное API и печатает ссылку на страницу блога.

```js
async function onEvent(event) {
  if (event.type === "post.changed") {
    const post = await api.getPost(event.data.slug)
    // отправить в рассылку, перевести, разметить, проиндексировать…
  }
}
```

Публичное API доступно уже сейчас и без ключа: `createClient("Имя_Канала")` → `getChannel`, `listPosts`, `getPost`, `getPostResources`, `listTags`, `searchPosts`.

Формат события (черновик, может измениться до запуска вебхуков):

```json
{
  "id": "evt_...",
  "type": "post.changed",
  "schema_version": 1,
  "created_at": "2026-11-30T12:00:00Z",
  "channel_id": "…",
  "data": { "slug": "42-my-post" }
}
```

## 5. Описать в манифесте (3 минуты)

Заполните `extension.yaml`:

- `name`, `description.ru`, `description.en` — что расширение даёт владельцу канала;
- `categories`: `seo`, `geo`, `crossposting`, `analytics`, `content`, `embed`;
- `scopes` — только нужные; `events` — на какие события подписаться (нужен scope `webhooks`);
- `endpoints.webhook_url` — публичный HTTPS-адрес вашего `/webhooks/seomeow`;
- `repo`, `license`, `homepage`;
- `status`: `planned`, пока сервис не запущен; потом `beta`, потом `stable`.
- `version` и `changelog` — с выхода из `planned`: каждое изменение поведения поднимает `version` (semver) и добавляет сверху запись с датой, логинами GitHub в `by`, ссылкой на PR в `pr` и изменениями на `ru` и `en`. Пример — в комментарии в `extension.yaml`.

Проверка: MCP-тул `validate_manifest` или в репозитории seomeow-open `npm run registry:validate`.

## 6. Отправить в каталог (2 минуты)

1. Форк `seo-meow/seomeow-open`.
2. Положите манифест в `registry/extensions/<id>/extension.yaml`.
3. `npm run registry:validate && npm run registry:build`, закоммитьте с `git commit -s`.
4. Откройте PR. После ревью команды SeoMeow расширение появится в каталоге с меткой `verified`.

Подробнее: `CONTRIBUTING.md`.

## Что в шаблоне

| Файл | Что это |
|---|---|
| `extension.yaml` | манифест расширения |
| `src/app.js` | HTTP-обработчик: `/health`, `/webhooks/seomeow` с проверкой подписи |
| `src/server.js` | запуск сервера и ваша логика `onEvent` |
| `scripts/send-test-event.js` | отправка подписанного тестового события |
| `test/app.test.js` | тесты на `node:test` (`npm test`) |
| `.env.example` | переменные окружения |
