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
| `--template block` | стартовый проект блоков для страниц блога: `npm run dev` показывает настоящий публичный блог с блоками в изолированных iframe, развёртывание на Cloudflare Workers или Vercel ([Блок на блоге за минуту](../../templates/block-starter/README.md)) |
| `--from <id>` | начать с расширения из каталога: копия его манифеста, `forked_from: <id>`, id по умолчанию `my-<id>`, автор из `git config user.name` |
| `--author`, `--author-url` | автор |
| `--github <login>` | логин GitHub: аватар и ссылка в каталоге |
| `--no-install` | не запускать `npm install` и `npm test` |

Своя версия готового расширения:

```bash
npx create-seomeow-extension --from rss --github ваш-логин   # папка my-rss, в манифесте forked_from: rss
```

Как выпустить её для других: [docs/publish-your-version.md](../../docs/publish-your-version.md).

Дальше: логика — функция `onEvent` в `src/server.js`; в каталог — PR с `registry/extensions/<id>/extension.yaml` в [seo-meow/seomeow-open](https://github.com/seo-meow/seomeow-open). Подробно: [templates/extension/README.md](../../templates/extension/README.md).

До публикации в npm: `npm run build` в корне репозитория, затем `node packages/create-extension/dist/index.js my-ext`.
