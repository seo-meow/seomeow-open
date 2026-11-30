# Выпуск SeoMeow Open: npm-пакеты и витрина

> **Что:** чеклист для команды: какие ключи добавить один раз, как выпустить версию, как проверить и как откатить.
> **Дата:** 2026-11-30. Конвейер: `.github/workflows/release.yml`.
> **Главное:**
> - Один тег `vX.Y.Z` на коммите из `main` выпускает всё: 4 пакета в npm (`@seomeow/sdk`, `@seomeow/embed`, `@seomeow/mcp`, `create-seomeow-extension`) и образ витрины `hb.alesharik.com/seomeow/seomeow-open:X.Y.Z` + `latest`.
> - Нужны три секрета репозитория: `NPM_TOKEN`, `DOCKER_USERNAME`, `DOCKER_PASSWORD`. Без `NPM_TOKEN` npm-шаг идёт вхолостую и пишет об этом предупреждение, ничего не публикует.
> - Публикация в npm с provenance работает только из публичного репозитория. Пока репозиторий приватный, тег выпустит только образ, а npm-шаг остановится с понятной ошибкой. Сделать репозиторий публичным решает Алекс.

## 1. Один раз: ключи

| Секрет | Где | Значение |
|---|---|---|
| `NPM_TOKEN` | репозиторий `seo-meow/seomeow-open` → Settings → Secrets and variables → Actions → New repository secret | npm-токен из шага 1.2 |
| `DOCKER_USERNAME` | там же | тот же логин Harbor, что в секретах `seo-meow/blogs` и `seo-meow/sitemapper` (робот с правом push в проект `seomeow`) |
| `DOCKER_PASSWORD` | там же | пароль или токен этого робота |

В `blogs` и `sitemapper` эти секреты заведены на уровне репозитория, поэтому здесь их тоже нужно добавить в репозиторий. Если удобнее, можно сделать их секретами организации и открыть доступ этому репозиторию: имена те же, менять workflow не нужно.

Необязательно: переменная репозитория `SITE_URL` (вкладка Variables, не Secrets), если адрес витрины будет не `https://extensions.seomeow.com`. Адрес по умолчанию задан в `site/src/config.ts` и пока не утверждён.

Ещё две необязательные переменные репозитория для витрины:
- `SITE_SHOW_GITHUB_LINKS=1`: показать ссылки «Открыть на GitHub» и ссылку на репозиторий в шапке. Ставить только после того, как репозиторий станет публичным: до этого посетители получат 404. Документация в любом случае собрана в саму витрину (`/docs/<slug>.html`).
- `SITE_FEEDBACK_API_BASE`: адрес backend, куда форма «Обратная связь и идеи» отправляет `POST /api/v1/extensions/{id}/feedback` (модуль `extension-feedback`, backend#39, флаг `SEOMEOW_EXTENSION_FEEDBACK_ENABLED`). Пока не задан, форма проверяет поля и пишет, что приём откроется после запуска.

### 1.1. Организация `@seomeow` в npm

1. Войти на https://www.npmjs.com (аккаунт с включённой 2FA).
2. Аватар → **Add Organization** → имя `seomeow` → бесплатный план (публичные пакеты без ограничений).
3. В организации → **Members** → пригласить второго сопровождающего с ролью Owner, чтобы доступ не зависел от одного человека.
4. Если имя `seomeow` занято, не выбирать другое самим: написать Алексу, понадобится переименовать пакеты.

Имя `create-seomeow-extension` (без scope) на 30.11 свободно; оно займётся первой публикацией.

### 1.2. Токен npm

1. Аватар → **Access Tokens** → **Generate New Token** (granular access token).
2. Name: `seomeow-open-release`.
3. Включить **Bypass two-factor authentication**: при 2FA на аккаунте без этой галочки публикация из CI упадёт с `EOTP`.
4. Packages and scopes → Permissions: **Read and write (publish and stage)** → **All Packages**. «All Packages» нужен для первой публикации: `create-seomeow-extension` ещё не существует, и выбрать его в списке нельзя. После первого релиза токен можно перевыпустить только на `@seomeow` и `create-seomeow-extension`.
5. Organizations: No access (публиковать это право не нужно).
6. Expiration: срок, который вы готовы отслеживать; поставьте напоминание перевыпустить токен до истечения.
7. Скопировать токен в секрет `NPM_TOKEN`.

## 1.3. Защита релиза (настройки GitHub и npm, один раз)

Сам workflow этого не обеспечит: файл workflow берётся из коммита, на который указывает тег, поэтому проверку «тег на `main`» может убрать тот, кто ставит тег. Любой, у кого есть право записи в репозиторий, может поставить тег `v*` на свою ветку и получить секреты. Сейчас право записи есть только у трёх администраторов; до того как добавлять других участников, настройте:

1. **Правило для тегов.** Settings → Rules → Rulesets → New tag ruleset: цель `v*`, запретить создание, изменение и удаление всем, кроме сопровождающих релиза. На бесплатном плане правила доступны только публичным репозиториям: включить сразу после публикации репозитория.
2. **Окружение `release`.** Settings → Environments → `release`: Required reviewers (второй сопровождающий), Deployment branches and tags → только теги `v*`. Секреты `NPM_TOKEN`, `DOCKER_USERNAME`, `DOCKER_PASSWORD` перенести из секретов репозитория в секреты окружения и добавить задачам `npm` и `image` строку `environment: ${{ needs.check.outputs.tagged == 'true' && 'release' || '' }}`. После этого запуск по pull request и тег без подтверждения секретов не видят.
3. **npm без долгоживущего токена.** После первого релиза включить Trusted Publishing для каждого из четырёх пакетов (npmjs.com → пакет → Settings → Trusted Publisher: `seo-meow/seomeow-open`, workflow `release.yml`, окружение `release`) и удалить `NPM_TOKEN`. Токен из шага 1.2 с правом «All Packages» и обходом 2FA нужен только для первой публикации: перевыпустить его узким или удалить сразу после неё.
4. **Actions.** Settings → Actions → General: «Require approval for all external contributors», права `GITHUB_TOKEN` по умолчанию только на чтение (уже так). Действия в workflow закреплены по SHA; обновлять их осознанно (Dependabot для `github-actions`).
5. **Ветка `main`.** Защита ветки: только через pull request с ревью, без force-push.

## 2. Выпуск версии

1. Смёржить PR в `main` (сначала #1, потом #2).
2. Тег на последнем коммите `main`:

   ```bash
   git checkout main && git pull
   git tag v0.1.0
   git push origin v0.1.0
   ```

   Или в GitHub: Releases → Draft a new release → Choose a tag → `v0.1.0` → Target `main` → Publish release.
3. Actions → **Release** → три задачи: `check` (типы, эмодзи, реестр, сборка, тесты), `npm`, `image`. Итог каждой задачи виден в Summary запуска.

Правила:
- Версия берётся из тега: `v0.2.0` → пакеты `0.2.0`. Файлы в репозитории можно не менять, скрипт `scripts/release/version.mjs` проставит версию при сборке.
- Тег должен указывать на коммит из `main`, иначе `check` падает.
- Пре-релиз `v0.2.0-rc.1` уходит в npm с тегом `next` (не `latest`), образ получает только `0.2.0-rc.1`, `latest` не двигается.
- Версия, которая уже есть в npm, пропускается. Повторный запуск после частичного сбоя безопасен: Actions → запуск → **Re-run failed jobs**.

## 3. Проверка

npm:

```bash
npm view @seomeow/sdk version
npm view @seomeow/embed version
npm view @seomeow/mcp version
npm view create-seomeow-extension version
npm view @seomeow/sdk@0.1.0 dist.attestations.provenance   # есть provenance
curl -fsSI https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js | head -1
npx -y create-seomeow-extension@0.1.0 --help
```

Integrity виджета (SRI). Шаг «Embed integrity (SRI)» джоба `npm` печатает в summary значение `sha384-…` для опубликованного файла. Сверить с тем, что отдаёт CDN, и только потом вписать:

```bash
curl -fsS https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js | openssl dgst -sha384 -binary | base64   # = значение из summary без "sha384-"
```

Совпало — вписать в `EMBED_INTEGRITY` (`packages/mcp/src/snippet.ts`, ключ — версия) и в `EMBED_SCRIPT_INTEGRITY` в blogs (`lib/extensions/channel.ts`). Тогда код из витрины, MCP и кабинета идёт с `integrity` и `crossorigin="anonymous"`, а страница `/embed` блога грузит скрипт только с этим хешем. Новая версия виджета = новый хеш: старое значение к новой версии не подходит.

Образ:

```bash
docker pull hb.alesharik.com/seomeow/seomeow-open:0.1.0
docker run --rm -d --name smo -p 8080:8080 hb.alesharik.com/seomeow/seomeow-open:0.1.0
curl -fsS http://127.0.0.1:8080/healthz                       # ok
curl -fsSI http://127.0.0.1:8080/ | grep -i content-type       # text/html
curl -fsSI http://127.0.0.1:8080/registry/index.json | grep -iE "content-type|access-control"
curl -fsSI http://127.0.0.1:8080/embed/iframe.html | grep -i frame-ancestors
docker rm -f smo
```

Что внутри образа: nginx без root на порту 8080; `/` витрина, `/registry/index.json` каталог (CORS `*`), `/embed/iframe.html` страница iframe для конструкторов сайтов, `/healthz` проверка живости. `index.html` и `iframe.html` не кешируются, `app.js` и `styles.css` со ссылкой с хешем кешируются на год, JSON на 5 минут.

Запуск на сервере и маршрут домена (`extensions.seomeow.com` → контейнер, порт 8080) этот PR не делает: это инфраструктура, как для других сервисов.

## 4. Откат

- **Неверный тег, запуск ещё идёт:** Actions → запуск → Cancel, затем `git push --delete origin vX.Y.Z` и `git tag -d vX.Y.Z`.
- **Плохая версия в npm:** ту же версию повторно опубликовать нельзя. Вернуть `latest` на прошлую и пометить плохую:

  ```bash
  npm dist-tag add @seomeow/sdk@0.1.0 latest
  npm deprecate @seomeow/sdk@0.1.1 "broken release, use 0.1.0"
  ```

  То же для остальных пакетов. Исправление выпускается следующей версией (`v0.1.2`). `npm unpublish` только в крайнем случае: npm разрешает его в первые 72 часа и не для пакетов, от которых уже зависят.
- **Плохой образ:** на сервере закрепить прошлый тег (`hb.alesharik.com/seomeow/seomeow-open:0.1.0` вместо `latest`) и перезапустить. Тег `latest` руками не двигать: следующий релиз передвинет его сам.
