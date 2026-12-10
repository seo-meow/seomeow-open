# Канал на вашем сайте: `@seomeow/embed`

> **Что:** лента последних постов Telegram-канала на любом сайте. Карточки ведут на страницы блога канала на SeoMeow.
> **Дата:** 2026-11-30, версия 0.1.0 (beta).
> **Главное:** три способа — web component, тег `<script>`, `<iframe>`. Без cookies, загрузка только когда виджет близко к экрану, около 4 КБ gzip.

`channel` — имя канала в Telegram (`Alexandr_Palchikov`), ссылка `https://t.me/...` или адрес блога (`alexandr-palchikov.seomeow.com`, свой домен).

| Атрибут | Значения | По умолчанию |
|---|---|---|
| `channel` | имя канала, ссылка t.me или адрес блога | обязателен |
| `limit` | 1–20 | 5 |
| `theme` | `light`, `dark`, `auto` (по теме системы) | `auto` |
| `lang` | `ru`, `en` | язык страницы, иначе `ru` |

Каждая карточка: заголовок, дата, короткое описание, картинка (если есть) и ссылка на страницу поста `https://<канал>.seomeow.com/post/<slug>`. В шапке — название канала, число подписчиков и кнопка «Подписаться в Telegram».

> Адрес CDN ниже заработает после публикации пакета в npm. До этого соберите пакет (`npm run build`) и возьмите файлы из `packages/embed/dist/`.

## Обычный HTML

Вариант 1, тег script: виджет появится на месте тега.

```html
<script
  src="https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js"
  data-channel="Alexandr_Palchikov"
  data-limit="5"
  data-theme="auto"
  data-lang="ru"
  async></script>
```

Чтобы вставить виджет в конкретный блок, добавьте `data-target="#news"` (CSS-селектор контейнера).

Вариант 2, web component: элемент можно поставить куда угодно, скрипт подключается один раз.

```html
<script src="https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js" async></script>

<seomeow-feed channel="Alexandr_Palchikov" limit="3" theme="light" lang="ru"></seomeow-feed>
```

Цвета и шрифт меняются CSS-переменными:

```css
seomeow-feed {
  --seomeow-accent: #e4572e;
  --seomeow-radius: 8px;
  --seomeow-font: "Inter", sans-serif;
  /* также: --seomeow-bg, --seomeow-fg, --seomeow-muted, --seomeow-border, --seomeow-accent-fg */
}
```

По умолчанию цвета взяты из дизайн-системы SeoMeow ([design-system.md](design-system.md)): светлая тема `#ffffff` / `#18181b`, акцент `#422ad5`; тёмная `#171717` / `#e5e5e5`, акцент `#818cf8`. Радиус 16px. Все пары текста проходят WCAG AA. Если посты не загрузились из-за сети, виджет показывает кнопку «Повторить». `prefers-reduced-motion` отключает анимацию.

## Tilda

1. Добавьте блок **T123 «HTML-код»** (раздел «Другое»).
2. Вставьте код варианта 1 (тег script) и опубликуйте страницу.

Если нужен iframe (например, в Zero Block), используйте вариант из раздела «iframe».

## WordPress

- **Блочный редактор:** блок **«Произвольный HTML» (Custom HTML)** → код варианта 1 или 2.
- **Тема или виджеты:** тот же код в виджет «HTML» в сайдбаре или подвале.
- **WordPress.com на тарифах без плагинов** вырезает `<script>`: используйте iframe.

## iframe (конструкторы, где нельзя вставить script)

```html
<iframe
  src="https://extensions.seomeow.com/embed/iframe.html?channel=Alexandr_Palchikov&limit=5&theme=auto&lang=ru"
  title="Посты канала"
  loading="lazy"
  style="width:100%;height:640px;border:0"></iframe>
```

Адрес `https://extensions.seomeow.com` — витрина расширений, страница iframe лежит в ней по пути `/embed/iframe.html`. Адрес пока не утверждён и заработает после первого деплоя витрины. Можно разместить `iframe.html` и `seomeow-embed.js` из пакета `@seomeow/embed` (папка `dist/`) у себя рядом друг с другом.

Страница iframe показывает только блоги SeoMeow: имя канала, ссылку `t.me` или адрес `https://<канал>.seomeow.com`. Для блога на своём домене разместите `iframe.html` у себя и добавьте хост в список `ALLOWED_HOSTS` внутри файла.

Страница iframe сообщает свою высоту родительской странице. Чтобы iframe подстраивал высоту автоматически, добавьте рядом:

```html
<script>
  window.addEventListener("message", function (e) {
    if (e.data && e.data.type === "seomeow:resize") {
      document.querySelectorAll('iframe[src*="iframe.html"]').forEach(function (f) {
        if (f.contentWindow === e.source) f.style.height = e.data.height + "px";
      });
    }
  });
</script>
```

> Хост для `iframe.html` пока не выбран: jsDelivr отдаёт HTML как текст, поэтому страницу iframe нужно разместить на своём сервере. Файлы: `iframe.html` и `seomeow-embed.js` из `packages/embed/dist/` (положите их рядом).

## Next.js (App Router)

```bash
npm install @seomeow/embed
```

```tsx
// components/ChannelFeed.tsx
"use client"

import { useEffect } from "react"

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "seomeow-feed": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        channel: string
        limit?: number | string
        theme?: "light" | "dark" | "auto"
        lang?: "ru" | "en"
      }
    }
  }
}

export function ChannelFeed({ channel, limit = 5 }: { channel: string; limit?: number }) {
  useEffect(() => {
    // Registers <seomeow-feed> in the browser only.
    void import("@seomeow/embed")
  }, [])
  return <seomeow-feed channel={channel} limit={limit} theme="auto" lang="ru" />
}
```

```tsx
// app/page.tsx
import { ChannelFeed } from "@/components/ChannelFeed"

export default function Page() {
  return <ChannelFeed channel="Alexandr_Palchikov" limit={3} />
}
```

## Включение и выключение

Лента показывается, пока у канала включено расширение «Канал на вашем сайте» (кабинет блога, «Расширения»). Виджет спрашивает у блога `GET /api/v1/extensions`:

- `embed` включено: обычная лента;
- выключено: строка «Лента отключена автором» и ссылка на блог, без ошибок и без постов. Сайты, где остался код, не ломаются;
- сервер ещё не знает расширений (404), сеть или ответ не разобрать: обычная лента, как до появления расширений.

Настройки (число постов, тема, язык) хранятся в кабинете; при повторном включении они те же, а код в кабинете собирается из них.

## Для поисковиков: `<noscript>`

Карточки виджета — обычные ссылки `<a href>` на канонические страницы постов, без `nofollow`. Виджет рисуется скриптом, поэтому в код из кабинета, витрины и MCP добавлен блок `<noscript>`: ссылки на последние посты (в кабинете) и на блог. Читатель с JavaScript его не видит, а поисковик или ИИ-краулер без JavaScript видит ссылки. Блок можно удалить, виджет от этого не зависит.

## Integrity (SRI)

После публикации версии в npm к тегу скрипта можно добавить `integrity="sha384-…"` и `crossorigin="anonymous"`: браузер выполнит файл с CDN, только если он совпадает побайтно. Значение для каждой версии печатает релиз (RELEASE.md, раздел 3); код из кабинета и витрины подставит его сам, когда его впишут.

## События

`<seomeow-feed>` отправляет `seomeow:load` (`detail.posts` — число постов), `seomeow:disabled` (автор выключил расширение) и `seomeow:error` (`detail.error`).

## Приватность и производительность

- Запросы только к публичному API блога канала (`/api/v1/channel`, `/api/v1/posts`, `/api/v1/extensions`), `credentials: "omit"`: виджет не ставит и не отправляет cookies.
- Данные загружаются, когда виджет оказывается в 200 px от видимой области; картинки — `loading="lazy"`.
- Shadow DOM: стили сайта не ломают виджет, стили виджета не влияют на сайт.
- Текст постов выводится как текст, не как HTML.
- Размер: `seomeow-embed.js` около 4 КБ gzip (проверяется при сборке, лимит 15 КБ).

## Демо

`examples/embed-demo.html`: все три способа на одной странице. Запуск: `npm run build`, затем `python3 -m http.server` в корне репозитория и откройте `http://localhost:8000/examples/embed-demo.html`.
