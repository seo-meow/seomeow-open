# Contributing / Участие

Русский ниже, English below.

## По-русски

### Правила
- Каждый коммит подписан по [DCO](https://developercertificate.org/): `git commit -s` добавляет строку `Signed-off-by: Имя <email>`. Этой строкой вы подтверждаете, что имеете право отдать код под Apache-2.0. CI не пропустит PR без неё.
- Перед PR: `npm install && npm run typecheck && npm run registry:validate && npm test`.
- Одна тема — один PR. Новое поведение — с тестом.
- Не добавляйте зависимости без нужды: эмбед должен оставаться меньше 15 КБ gzip.

### Как добавить расширение в каталог
1. Создайте проект из шаблона: скопируйте `templates/extension` или вызовите MCP-тул `scaffold_extension`.
2. Заполните `extension.yaml`: `id` (латиница, цифры, дефис), `name`, `description.ru` и `description.en`, `author`, `kind: service` или `widget`, `categories`, `scopes`, `status`, `license`, `repo`.
3. Положите манифест в `registry/extensions/<id>/extension.yaml` (папка = `id`).
4. Проверьте: `npm run registry:validate`, затем `npm run registry:build` и закоммитьте обновлённый `registry/index.json`.
5. Откройте PR. Команда SeoMeow проверит манифест и ссылки, после ревью расширение получает метку `verified`.

Что важно:
- Статус честный: `planned`, пока сервис не работает; `beta`, пока есть известные ограничения.
- Запрашивайте только нужные `scopes`.
- Код расширения живёт в вашем репозитории и на ваших серверах. В этот репозиторий попадает только манифест.
- На странице встроенного расширения («Контрибьюторы» и история обновлений) показаны все, у кого есть коммиты в репозиториях seo-meow этого расширения: этот репозиторий и сервис расширения, команда и внешние разработчики. Авторы сторонних открытых проектов, из которых взят код или шаблон, и боты не показываются. Логины и источники - в `registry/contributors.json`.

### Как сообщить об уязвимости
Не в открытых issues. См. [SECURITY.md](SECURITY.md).

## In English

### Rules
- Sign off every commit under the [DCO](https://developercertificate.org/): `git commit -s` adds `Signed-off-by: Name <email>`. CI rejects PRs without it.
- Before opening a PR: `npm install && npm run typecheck && npm run registry:validate && npm test`.
- One topic per PR. New behaviour comes with a test.
- Avoid new dependencies: the embed must stay under 15 KB gzip.

### Adding an extension to the catalog
1. Start from the template: copy `templates/extension` or call the MCP tool `scaffold_extension`.
2. Fill in `extension.yaml`: `id` (lowercase letters, digits, hyphens), `name`, `description.ru` and `description.en`, `author`, `kind: service` or `widget`, `categories`, `scopes`, `status`, `license`, `repo`.
3. Put the manifest at `registry/extensions/<id>/extension.yaml` (folder name = `id`).
4. Run `npm run registry:validate`, then `npm run registry:build`, and commit the updated `registry/index.json`.
5. Open a PR. The SeoMeow team reviews the manifest and links; after review the extension gets the `verified` label.

Keep the status honest, request only the scopes you need. Your extension's code stays in your repository and on your servers; only the manifest lands here.

A built-in extension's page (Contributors and the update history) credits everyone with commits in that extension's seo-meow repositories: this one and the extension's service, team and outside developers alike. Authors of third-party open source projects the code or a template came from, and bots, are not shown. Logins and their sources: `registry/contributors.json`.
