# create-seomeow-extension

> **Что:** создать расширение SeoMeow одной командой, без настройки.
> **Главное:** `npx create-seomeow-extension my-ext` → папка `my-ext` с шаблоном, проверенным манифестом, `.env` со случайным секретом, установленными зависимостями и пройденными тестами.

English: one command creates a ready SeoMeow extension project: template, validated manifest, `.env` with a random webhook secret, installed dependencies, passing tests.

```bash
npx create-seomeow-extension my-ext
cd my-ext
npm start                            # http://localhost:3000
npm run send-test-event -- 42-test   # во втором терминале, ответ 200
```

| Опция | Что делает |
|---|---|
| `[directory]` | куда создать (по умолчанию `./<id>`) |
| `--name <text>` | название в каталоге |
| `--kind service\|widget` | тип расширения (по умолчанию `service`) |
| `--author`, `--author-url` | автор |
| `--no-install` | не запускать `npm install` и `npm test` |

Дальше: логика — функция `onEvent` в `src/server.js`; в каталог — PR с `registry/extensions/<id>/extension.yaml` в [seo-meow/seomeow-open](https://github.com/seo-meow/seomeow-open). Подробно: [templates/extension/README.md](../../templates/extension/README.md).

До публикации в npm: `npm run build` в корне репозитория, затем `node packages/create-extension/dist/index.js my-ext`.
