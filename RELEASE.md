# Выпуск SeoMeow Open: npm-пакеты и витрина

> **Что:** чеклист для команды: что настроить один раз, как выпустить версию, как проверить и как откатить.
> **Дата:** 2026-12-01. Конвейер: `.github/workflows/release.yml`.
> **Главное:**
> - Один тег `vX.Y.Z` на коммите из `main` выпускает всё: 4 пакета в npm (`@seomeow/sdk`, `@seomeow/embed`, `@seomeow/mcp`, `create-seomeow-extension`) и образ витрины `hb.alesharik.com/seomeow/seomeow-open:X.Y.Z` + `latest`.
> - npm публикует через trusted publishing (OIDC), без npm-токена в секретах. Один раз нужно создать пакеты заглушкой (`scripts/release/bootstrap-first-publish.mjs`) и на каждом пакете добавить Trusted Publisher. После этого первый тег нужно поставить в течение 2 дней.
> - Секреты репозитория: только `DOCKER_USERNAME` и `DOCKER_PASSWORD`. `NPM_TOKEN` больше не нужен.
> - Пока репозиторий приватный, пакеты публикуются без provenance (npm даёт её только публичным репозиториям), summary запуска об этом предупреждает. Сделать репозиторий публичным решает Алекс.

## 1. Один раз: npm (владелец, по порядку)

Почему так: npm объявил, что токены с обходом 2FA примерно с января 2027 смогут только stage-публикацию, без прямой публикации (github.blog/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation). Поэтому инструкции про granular token с **Bypass two-factor authentication** здесь больше нет: релиз идёт через trusted publishing (docs.npmjs.com/trusted-publishers). Trusted Publisher можно добавить только существующему пакету, отсюда разовая заглушка.

1. **2FA на npm.** https://www.npmjs.com → аватар → Account → Two-Factor Authentication → включить (приложение-аутентификатор или ключ безопасности). Аккаунт должен быть Owner в организации `seomeow` (уже создана). Второго сопровождающего пригласить в Members с ролью Owner, чтобы доступ не зависел от одного человека.
2. **Заглушки (один раз, локально, Node 20+).** На свежем `main`:

   ```bash
   npm login                                                  # тот самый аккаунт с 2FA
   node scripts/release/bootstrap-first-publish.mjs           # проверка: все 4 имени "free", ничего не публикует
   node scripts/release/bootstrap-first-publish.mjs --yes     # публикация, npm спросит код 2FA на каждый пакет
   ```

   Скрипт публикует в каждый пакет версию `0.0.0-bootstrap.0` с dist-tag `bootstrap` и `--access public`: только `package.json` и README, без кода, `bin` и install-скриптов. Не первую версию релиза специально: версия, опубликованная руками, была бы без provenance, а тег пропустил бы её как «уже есть в npm», и Trusted Publisher не получил бы свою первую публикацию. Без `--yes` скрипт ничего не публикует; с `--yes` отказывается, если нет `npm login` или 2FA выключена. Если имя занято чужим аккаунтом, скрипт останавливается до любой публикации: другое имя самим не выбирать, написать Алексу. Повторный запуск пропускает уже созданные вами пакеты. npm может поставить `latest` на заглушку, пока других версий нет: первый релиз передвинет его сам.
3. **Окружение GitHub `npm-publish`.** Задача `npm` при запуске по тегу работает в окружении `npm-publish` (pull request и запуск без тега идут вхолостую и без окружения). Settings → Environments → New environment → `npm-publish`:
   - Deployment branches and tags → Selected branches and tags → Add rule → Tag → `v*`;
   - Required reviewers (по желанию админа): второй сопровождающий; тогда каждая публикация ждёт его подтверждения в Actions.

   Ограничение GitHub: на бесплатном плане правила окружений (теги, ревьюеры) настраиваются только в публичном репозитории. Пока репозиторий приватный, задача ссылается на окружение без правил; включить их сразу после публикации репозитория.
4. **Trusted Publisher на каждом из 4 пакетов.** Ссылки печатает скрипт из шага 2:
   - https://www.npmjs.com/package/@seomeow/sdk/access
   - https://www.npmjs.com/package/@seomeow/embed/access
   - https://www.npmjs.com/package/@seomeow/mcp/access
   - https://www.npmjs.com/package/create-seomeow-extension/access

   На странице: Trusted Publisher → Select your publisher → **GitHub Actions**, поля (регистр важен):

   | Поле | Значение |
   |---|---|
   | Organization or user | `seo-meow` |
   | Repository | `seomeow-open` |
   | Workflow filename | `release.yml` (только имя файла, без `.github/workflows/`) |
   | Environment name | `npm-publish` |
   | Allowed actions | отметить **npm publish** (stage publish разрешён всегда; новые конфигурации без этой галочки умеют только stage, и релиз упадёт) |

5. **В течение 2 дней после шага 4: тег.** Новая конфигурация Trusted Publisher должна сделать первую успешную публикацию за 2 дня, иначе истекает: останется только удалить её и создать заново. Поэтому шаг 4 делать, когда PR уже в `main` и тег можно поставить в тот же день (раздел 2). В summary задачи `npm` должны быть строки «published» по всем четырём пакетам.
6. **После первого релиза.** На каждом пакете Settings → Publishing access → **Require two-factor authentication and disallow tokens** (OIDC продолжит работать). Если раньше заводили секрет `NPM_TOKEN` или npm-токен для релиза: удалить секрет и отозвать токен (Access Tokens → Delete).

Если тег упал на публикации: summary и лог показывают, у какого пакета и что проверить. Частые причины: опечатка в полях Trusted Publisher, не отмечено «npm publish», пакет не создан заглушкой. Исправить и нажать Actions → запуск → **Re-run failed jobs**, пока не прошли 2 дня. Уже опубликованные версии при повторе пропускаются.

`NPM_TOKEN` как запасной путь: если секрет всё же задан, задача передаёт его npm, но npm сначала пробует OIDC и берёт токен, только если OIDC не сработал. В summary тогда предупреждение про срок отключения таких токенов. Заводить его не нужно.

## 1.1. Один раз: остальные секреты и переменные

| Секрет | Где | Значение |
|---|---|---|
| `DOCKER_USERNAME` | репозиторий `seo-meow/seomeow-open` → Settings → Secrets and variables → Actions → New repository secret | тот же логин Harbor, что в секретах `seo-meow/blogs` и `seo-meow/sitemapper` (робот с правом push в проект `seomeow`) |
| `DOCKER_PASSWORD` | там же | пароль или токен этого робота |
| `NPM_TOKEN` | не нужен | npm публикует через trusted publishing (раздел 1) |

В `blogs` и `sitemapper` эти секреты заведены на уровне репозитория, поэтому здесь их тоже нужно добавить в репозиторий. Если удобнее, можно сделать их секретами организации и открыть доступ этому репозиторию: имена те же, менять workflow не нужно.

Необязательно: переменная репозитория `SITE_URL` (вкладка Variables, не Secrets), если адрес витрины будет не `https://extensions.seomeow.com`. Адрес по умолчанию задан в `site/src/config.ts` и пока не утверждён.

Ещё две необязательные переменные репозитория для витрины:
- `SITE_SHOW_GITHUB_LINKS=1`: показать ссылки «Открыть на GitHub» и ссылку на репозиторий в шапке. Ставить только после того, как репозиторий станет публичным: до этого посетители получат 404. Документация в любом случае собрана в саму витрину (`/docs/<slug>.html`).
- `SITE_FEEDBACK_API_BASE`: адрес backend, куда форма «Обратная связь и идеи» отправляет `POST /api/v1/extensions/{id}/feedback` (модуль `extension-feedback`, backend#39, флаг `SEOMEOW_EXTENSION_FEEDBACK_ENABLED`). Пока не задан, форма проверяет поля и пишет, что приём откроется после запуска.

## 1.2. Защита релиза (настройки GitHub, один раз)

Сам workflow этого не обеспечит: файл workflow берётся из коммита, на который указывает тег, поэтому проверку «тег на `main`» может убрать тот, кто ставит тег. Любой, у кого есть право записи в репозиторий, может поставить тег `v*` на свою ветку. Сейчас право записи есть только у трёх администраторов; до того как добавлять других участников, настройте:

1. **Правило для тегов.** Settings → Rules → Rulesets → New tag ruleset: цель `v*`, запретить создание, изменение и удаление всем, кроме сопровождающих релиза. На бесплатном плане правила доступны только публичным репозиториям: включить сразу после публикации репозитория.
2. **Окружения.** `npm-publish` для npm описано в разделе 1, шаг 3; Trusted Publisher с `Environment name: npm-publish` принимает публикацию только из этого окружения. Для образа так же можно завести окружение `release` (теги `v*`, ревьюер), перенести в него `DOCKER_USERNAME` и `DOCKER_PASSWORD` и добавить задаче `image` строку `environment: ${{ needs.check.outputs.tagged == 'true' && 'release' || '' }}`.
3. **Actions.** Settings → Actions → General: «Require approval for all external contributors», права `GITHUB_TOKEN` по умолчанию только на чтение (уже так). Действия в workflow закреплены по SHA; обновлять их осознанно (Dependabot для `github-actions`).
4. **Ветка `main`.** Защита ветки: только через pull request с ревью, без force-push.

## 2. Выпуск версии

1. Смёржить PR в `main` (сначала #1, потом #2).
2. Тег на последнем коммите `main`:

   ```bash
   git checkout main && git pull
   git tag v0.1.0
   git push origin v0.1.0
   ```

   Или в GitHub: Releases → Draft a new release → Choose a tag → `v0.1.0` → Target `main` → Publish release.
3. Actions → **Release** → три задачи: `check` (типы, эмодзи, реестр, сборка, тесты), `npm`, `image`. Итог каждой задачи виден в Summary запуска. Если у окружения `npm-publish` есть ревьюеры, задача `npm` ждёт подтверждения (Review deployments).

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
npm view @seomeow/sdk@0.1.0 dist.attestations.provenance   # есть provenance (только из публичного репозитория)
npm view @seomeow/sdk dist-tags                              # latest = версия релиза, bootstrap = 0.0.0-bootstrap.0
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
