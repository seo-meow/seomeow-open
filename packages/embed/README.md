# @seomeow/embed

Show a SeoMeow channel's latest posts on any website. Cards link to the post pages of the channel's SeoMeow blog. No cookies, lazy loading, Shadow DOM, about 3.5 KB gzip.

```html
<script src="https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js"
  data-channel="Alexandr_Palchikov" data-limit="5" data-theme="auto" data-lang="ru" async></script>
```

```html
<seomeow-feed channel="Alexandr_Palchikov" limit="3" theme="light" lang="en"></seomeow-feed>
```

```js
import "@seomeow/embed" // registers <seomeow-feed>
```

Attributes: `channel` (username, t.me link or blog URL), `limit` (1-20, default 5), `theme` (`light` | `dark` | `auto`), `lang` (`ru` | `en`). An iframe page (`dist/iframe.html?channel=...`) is included for site builders.

Snippets for plain HTML, Tilda, WordPress and Next.js: [docs/embed.md](https://github.com/seo-meow/seomeow-open/blob/main/docs/embed.md).

License: Apache-2.0.
