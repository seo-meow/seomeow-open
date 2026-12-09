/**
 * demo/embed/index.html: the embed widget (packages/embed, built next to the page as
 * seomeow-embed.js) on a page that plays "your site", showing the real latest posts of the
 * Alexandr_Palchikov blog from its public API at the moment the page opens. The only script is the
 * widget from the same folder; the size shown is measured on the build.
 */
import { connectButton, esc, finalBlock, footerLine, page, sourcesBlock } from "./kit.js"

export const EMBED_DEMO = { channel: "Alexandr_Palchikov", blog: "https://alexandr-palchikov.seomeow.com", limit: 3 }

/** The code from docs/embed.md (the npm package on jsDelivr), with this channel filled in. */
export const embedCode = (src = "https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js") =>
  `<script src="${src}" data-channel="${EMBED_DEMO.channel}" data-limit="5" data-theme="auto" data-lang="ru" async></script>`

const CSS = `
.site { padding: 0; overflow: hidden; margin-top: var(--space-5); }
.bar { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); font-size: var(--text-xs); color: var(--color-text-muted); }
.bar i { width: 10px; height: 10px; border-radius: 50%; background: var(--color-border-strong); flex: none; }
.bar span { margin-left: var(--space-2); flex: 1; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-full); padding: 2px var(--space-3); }
.page { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: var(--space-5); padding: var(--space-5); }
.fake { display: grid; gap: var(--space-3); align-content: start; }
.fake i { display: block; height: 12px; border-radius: var(--radius-full); background: var(--color-surface-2); }
.fake .h { height: 22px; width: 70%; background: var(--color-border); }
.fake .img { height: 120px; border-radius: var(--radius-lg); }
.fake .s { width: 55%; }
.slot { position: relative; border: 2px dashed var(--color-accent); border-radius: var(--radius-lg); padding: var(--space-3); min-height: 240px; }
.slot .tag { position: absolute; top: -11px; left: var(--space-3); background: var(--color-surface); padding: 0 var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--color-link); }
.code { position: relative; }
.code pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--text-sm); }
.code .size { font-size: var(--text-sm); color: var(--color-text-secondary); margin-top: var(--space-3); }
.themes { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-3); }
.themes figure { margin: 0; border-radius: var(--radius-lg); padding: var(--space-3); border: 1px solid var(--color-border); }
.themes figure { background: var(--color-surface-2); border: 0; }
.themes figcaption { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--color-text-secondary); margin-bottom: var(--space-2); }
@media (max-width: 639px) {
  .page { grid-template-columns: minmax(0, 1fr); padding: var(--space-4); }
  .fake .img { display: none; }
  .themes { grid-template-columns: minmax(0, 1fr); }
}
`

/** The page theme decides the widget's: ?theme= or the site's saved choice, else the system's. */
const SYNC_THEME = `<script>(function () { var t = document.documentElement.getAttribute("data-theme"); if (t) document.querySelectorAll("seomeow-feed[data-follow]").forEach(function (f) { f.setAttribute("theme", t) }) })()</script>`

export function renderEmbedDemo({ gzipBytes }: { gzipBytes: number }): string {
  const host = EMBED_DEMO.blog.replace(/^https:\/\//, "")
  const kb = Math.max(1, Math.round(gzipBytes / 1024))
  const feed = (attrs: string) => `<seomeow-feed channel="${EMBED_DEMO.channel}" lang="ru" ${attrs}></seomeow-feed>`
  const body = `<header>
<p class="kicker"><span class="pill">Живой пример</span><span>посты блога <a href="${EMBED_DEMO.blog}">${host}</a> грузятся в момент открытия страницы</span></p>
<h1><em>Это не картинка.</em> Последние посты канала загрузились на эту страницу только что.</h1>
<div class="cta">${connectButton("embed", "Поставить на свой сайт")}<a class="alt" href="#code">Код вставки ↓</a></div>
</header>

<section class="site" aria-labelledby="h-site">
<div class="bar" aria-hidden="true"><i></i><i></i><i></i><span>твой сайт</span></div>
<div class="page">
<div class="fake" aria-hidden="true"><i class="h"></i><i></i><i></i><i class="s"></i><i class="img"></i><i></i><i class="s"></i></div>
<div class="slot"><span class="tag" id="h-site">Лента канала</span>${feed(`limit="${EMBED_DEMO.limit}" theme="auto" data-follow`)}</div>
</div>
</section>

<section id="code" aria-labelledby="h-code"><h2 id="h-code">Одна строка - и новые посты появляются на сайте сами</h2>
<div class="code"><pre>${esc(embedCode())}</pre>
<p class="size">Вставляется в Tilda, WordPress или любой конструктор. Виджет весит около ${kb} КБ, без cookies и трекеров. Каждый пост ведёт на свою страницу в блоге.</p></div>
<details><summary>Что можно поменять</summary><ul>
<li><code>data-limit</code> - сколько постов показать.</li>
<li><code>data-theme</code> - <code>light</code>, <code>dark</code> или <code>auto</code> (как у системы читателя).</li>
<li><code>data-lang</code> - <code>ru</code> или <code>en</code>, язык подписей.</li>
</ul><p>Посты берутся из открытого API блога: без ключа, прямо из браузера читателя. Когда выходит новый пост в канале, он появляется в блоге и в ленте на сайте.</p></details>
</section>

<section aria-labelledby="h-th"><h2 id="h-th">Светлая и тёмная - под цвет сайта</h2>
<div class="themes">
<figure class="light"><figcaption>data-theme="light"</figcaption>${feed('limit="1" theme="light"')}</figure>
<figure class="dark"><figcaption>data-theme="dark"</figcaption>${feed('limit="1" theme="dark"')}</figure>
</div></section>

${finalBlock("embed", "Лента твоего канала на твоём сайте", "Поставить на свой сайт")}

${sourcesBlock(
  [
    { name: "Открытый API блога", url: `${EMBED_DEMO.blog}/api/v1/posts?page=0&size=${EMBED_DEMO.limit}`, what: "последние посты, их заголовки, даты и картинки" },
    { name: "Код виджета", what: "packages/embed в открытом репозитории SeoMeow, собран вместе с этой страницей" },
  ],
  "Без снимка: посты живые, на момент открытия страницы.",
)}
${footerLine("embed", "Канал на вашем сайте")}
<script src="seomeow-embed.js"></script>
${SYNC_THEME}`

  return page({ title: "Пример: лента канала на твоём сайте", css: CSS, body })
}
