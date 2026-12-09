# Crosspost: пример и скриншоты

> **Что:** скриншоты примера расширения crosspost (`site/dist/demo/crosspost/`) после переделки T30 «показывай, не рассказывай».
> **Дата:** 2026-12-09.
> **Главное:** первый экран - один пост слева, от него веер к 11 настоящим логотипам площадок с отметкой «сам» (5) или «вставь» (6). Ниже - пост в виде выбранной сети: тред цепочкой, фото, кольцо лимита; формат, время, правка и прикрепление файла. Ничего не отправляется; push и PR не выполнялись.

Пост: [«Мой хак последнего года»](https://alexandr-palchikov.seomeow.com/post/111-moy-khak-poslednego-goda), 13.02.2025, сохранён из публичного API 09.12.2026 вместе с фото (`extensions/crosspost/demo/post.json`, `p111.jpg`). Файлов-вложений в API блога нет (в схеме контента только Image и YouTube), поэтому файл в примере прикрепляется локально в браузере. Логотипы и их источники: [site/assets/logos/README.md](../../../site/assets/logos/README.md). Таблица платформ, отложенное размещение и файлы: [docs/extensions/crosspost.md](../../extensions/crosspost.md).

| Что | Светлая | Тёмная |
|---|---|---|
| Вся страница, 1280 | [demo-1280-light.png](demo-1280-light.png) | [demo-1280-dark.png](demo-1280-dark.png) |
| Вся страница, 375 | [demo-375-light.png](demo-375-light.png) | [demo-375-dark.png](demo-375-dark.png) |
| Первый экран, 375 | [demo-375-first-screen.png](demo-375-first-screen.png) | |
| ВКонтакте открыт: готовый текст, «Скопировать», «Открыть ВКонтакте», причина мелкой строкой | [demo-vk-1280.png](demo-vk-1280.png) | [demo-vk-375-dark.png](demo-vk-375-dark.png) |
| Mastodon: «Анонс + ссылка», через 30 мин - «площадка отложит сама» | [demo-mastodon-teaser-delay-1280.png](demo-mastodon-teaser-delay-1280.png) | |
| Bluesky: «Править», первая часть длиннее лимита - кольцо красное, «-42», «Сбросить к авто» | | [demo-bluesky-edit-1280-dark.png](demo-bluesky-edit-1280-dark.png) |

Как снято: headless Google Chrome через DevTools Protocol, эмуляция ширины 1280 (DPR 1) и 375 (DPR 2, mobile), `prefers-color-scheme` light/dark, страница с локального сервера сборки `site/dist`. Во всех снимках ширина документа равна ширине окна (горизонтальной прокрутки нет), ошибок JavaScript нет.
