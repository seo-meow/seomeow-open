# Security / Безопасность

## Сообщить об уязвимости

Не открывайте публичный issue. Используйте приватный канал GitHub: вкладка **Security → Report a vulnerability** в этом репозитории. Мы подтвердим получение в течение 3 рабочих дней и сообщим план исправления.

Укажите: что уязвимо (пакет, версия, файл), как воспроизвести, какое влияние вы ожидаете.

## Что входит

- Пакеты `@seomeow/sdk`, `@seomeow/embed`, `@seomeow/mcp`, шаблон `templates/extension`, валидатор реестра.
- Манифесты в `registry/`, если они вводят пользователей в заблуждение (подмена автора, ссылки на вредоносные ресурсы).

Уязвимости в самом сервисе SeoMeow (`*.seomeow.com`) тоже сообщайте этим путём.

## Принципы

- Чужой код не исполняется в ядре SeoMeow: расширения работают как внешние сервисы.
- Ключи (с волны 2) хранятся только хэшем, со scope на канал, с отзывом и журналом.
- Вебхуки подписаны HMAC-SHA256 с меткой времени (`X-SeoMeow-Signature: t=<unix>,v1=<hex>`); проверяйте подпись и окно времени, например через `verifyWebhookSignature` из `@seomeow/sdk`.

---

## Reporting a vulnerability

Do not open a public issue. Use GitHub's private channel: **Security → Report a vulnerability** in this repository. We acknowledge within 3 business days and share a fix plan.

Scope: the `@seomeow/sdk`, `@seomeow/embed`, `@seomeow/mcp` packages, `templates/extension`, the registry validator, misleading manifests in `registry/`, and the SeoMeow service itself (`*.seomeow.com`).
