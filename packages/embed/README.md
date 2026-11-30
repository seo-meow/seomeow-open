# @seomeow/embed

Show a SeoMeow channel's latest posts on any website. Cards link to the post pages of the channel's SeoMeow blog. No cookies, lazy loading, Shadow DOM, about 4 KB gzip.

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

The feed shows while the channel has the embed extension on in the SeoMeow dashboard (`GET /api/v1/extensions` of the blog). Turned off, it shows "The author has turned this feed off" with a link to the blog, and fires `seomeow:disabled`; a server without the extensions API (404) or a network error keeps the feed on. Events: `seomeow:load`, `seomeow:disabled`, `seomeow:error`.

Snippets for plain HTML, Tilda, WordPress and Next.js: [docs/embed.md](https://github.com/seo-meow/seomeow-open/blob/main/docs/embed.md).

License: Apache-2.0.
