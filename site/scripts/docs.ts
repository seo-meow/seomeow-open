import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, posix } from "node:path"
import { Marked, type Tokens } from "marked"
import { CONNECT_URL, DEFAULT_LOGIN_URL, githubBlobUrl, REPO_URL } from "../src/config.js"
import { type DocEntry, DOCS, docForSource } from "../src/docs.js"

/**
 * Renders repository Markdown docs (site/src/docs.ts) into static pages dist/docs/<slug>.html in
 * the site layout: tokens and styles of the catalog, anchors on headings, copy buttons on code,
 * a contents sidebar. Links between docs point to the built pages; links to other repository
 * files become "Open on GitHub" links only when GitHub links are on, otherwise plain text.
 */

export interface DocsBuildOptions {
  repoDir: string
  outDir: string
  showGithub: boolean
  /** Query string for CSS/JS cache busting, e.g. "?v=1a2b3c4d" per file. */
  assetVersion: (file: string) => string
  /** «Войти» in the header; default DEFAULT_LOGIN_URL (src/config.ts). */
  loginUrl?: string
}

/** Files of the site itself that docs may link to, mapped to their place in dist/. */
const SITE_FILES: Record<string, string> = {
  "site/llms.txt": "llms.txt",
  "site/tokens.css": "tokens.css",
  "site/styles.css": "styles.css",
}

const esc = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/**
 * GitHub-style heading id from the heading's plain text (headingText): lowercase letters and digits
 * of any script, spaces to hyphens. Every other character, `<`, `>` and `&` included, is dropped.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }

interface InlineToken {
  type: string
  text?: string
  tokens?: InlineToken[]
}

/**
 * Plain text of a heading from its Markdown tokens, not from its rendered HTML: no tag stripping,
 * no unescaping of our own output. Basic entities written in the source are decoded in one pass, so
 * `&amp;lt;` stays `&lt;`. Raw HTML in a heading is shown as text on the site, so it stays text here.
 */
export function headingText(tokens: InlineToken[]): string {
  return tokens
    .map((t) => (t.tokens?.length ? headingText(t.tokens) : t.type === "br" ? " " : (t.text ?? "").replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) => ENTITIES[e]!)))
    .join("")
}

interface Rendered {
  title: string
  html: string
  toc: { id: string; text: string }[]
}

const STRINGS = {
  ru: { copy: "Скопировать", copied: "Скопировано", failed: "Выдели и скопируй вручную", code: "Код", table: "Таблица", anchor: "Ссылка на раздел", toc: "На этой странице", mermaid: "Схема в формате Mermaid: GitHub и редакторы с поддержкой Mermaid рисуют её картинкой, здесь показан её текст." },
  en: { copy: "Copy", copied: "Copied", failed: "Select and copy by hand", code: "Code", table: "Table", anchor: "Link to section", toc: "On this page", mermaid: "A Mermaid diagram: GitHub and Mermaid-aware editors draw it as a picture; here it is shown as text." },
}

/** Markdown of one doc to HTML. `source` is its repository path, used to resolve relative links. */
export function renderMarkdown(markdown: string, source: string, lang: "ru" | "en", showGithub: boolean): Rendered {
  const t = STRINGS[lang]
  const used = new Map<string, number>()
  const toc: Rendered["toc"] = []
  let title = ""
  const marked = new Marked({ gfm: true })
  marked.use({
    renderer: {
      heading(this: { parser: { parseInline: (tokens: Tokens.Generic[]) => string } }, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens)
        const plain = headingText(token.tokens as InlineToken[])
        if (token.depth === 1 && !title) {
          title = plain
          return `<h1 id="top" tabindex="-1">${inner}</h1>\n`
        }
        const base = slugify(plain) || "section"
        const n = used.get(base) ?? 0
        used.set(base, n + 1)
        const id = n === 0 ? base : `${base}-${n}`
        if (token.depth === 2) toc.push({ id, text: plain })
        return `<h${token.depth} id="${esc(id)}">${inner}<a class="anchor" href="#${esc(id)}" aria-label="${esc(t.anchor)}: ${esc(plain)}">#</a></h${token.depth}>\n`
      },
      code(token: Tokens.Code) {
        // No diagram renderer runs on the site (no external scripts): a Mermaid block stays text, with a note.
        const note = token.lang === "mermaid" ? `<p class="hint" data-mermaid-note>${esc(t.mermaid)}</p>\n` : ""
        return `${note}<div class="code"><pre tabindex="0" aria-label="${esc(t.code)}"><code>${esc(token.text)}</code></pre><button type="button" class="btn btn-sm copy" data-copy data-copied="${esc(t.copied)}" data-failed="${esc(t.failed)}">${esc(t.copy)}</button></div>\n`
      },
      html(token: Tokens.HTML | Tokens.Tag) {
        // Docs are ours, but raw HTML never runs on the site: show it as text.
        return esc(token.text)
      },
      link(this: { parser: { parseInline: (tokens: Tokens.Generic[]) => string } }, token: Tokens.Link) {
        const text = this.parser.parseInline(token.tokens)
        const href = resolveLink(token.href, source, showGithub)
        if (href === null) return `<span class="doc-file">${text}</span>`
        const external = /^https?:\/\//.test(href)
        return `<a href="${esc(href)}"${external ? ' target="_blank" rel="noopener"' : ""}>${text}</a>`
      },
    },
  })
  const raw = marked.parse(markdown, { async: false }) as string
  const html = raw
    .replaceAll("<table>", `<div class="table-wrap" role="region" tabindex="0" aria-label="${esc(t.table)}"><table>`)
    .replaceAll("</table>", "</table></div>")
  return { title, html, toc }
}

/**
 * Where a Markdown link goes on the site. Built docs → their page (anchor kept); site files →
 * their copy in dist; other repository files → GitHub when allowed, else null (rendered as text).
 */
export function resolveLink(href: string, source: string, showGithub: boolean): string | null {
  // Absolute links into this repository: a built doc becomes its page, the rest needs GitHub links on.
  const repo = href.match(/^https:\/\/github\.com\/seo-meow\/seomeow-open(?:\/(?:blob|tree)\/[^/]+\/([^#?]*))?\/?(#.*)?$/)
  if (repo) {
    const doc = repo[1] ? docForSource(repo[1]) : undefined
    if (doc) return `${doc.slug}.html${repo[2] ?? ""}`
    return showGithub ? href : null
  }
  if (/^(?:https?:|mailto:)/i.test(href)) return href
  if (href.startsWith("#")) return href
  const [path = "", anchor = ""] = href.split("#")
  const target = posix.normalize(posix.join(posix.dirname(source), path))
  const doc = docForSource(target)
  if (doc) return `${doc.slug}.html${anchor ? `#${anchor}` : ""}`
  const siteFile = SITE_FILES[target]
  if (siteFile) return `../${siteFile}`
  if (target.startsWith("..")) return null
  return showGithub ? githubBlobUrl(target) : null
}

/** Header icons: lucide (as in seo-meow/blogs), 24px, stroke 2. Same markup as site/index.html. */
const SVG = (body: string, size = 24, cls = "") =>
  `<svg${cls ? ` class="${cls}"` : ""} viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON_SEARCH = SVG('<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>')
const ICON_MOON = SVG('<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>', 24, "i-moon")
const ICON_SUN = SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>', 24, "i-sun")
const ICON_LOGIN = SVG('<path d="m10 17 5-5-5-5"/><path d="M15 12H3"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>', 20)
const ICON_MENU = SVG('<path d="M4 5h16M4 12h16M4 19h16"/>')

/** An attribute-safe URL. */
const attr = (url: string) => url.replaceAll("&", "&amp;")

function navLinks(showGithub: boolean): string {
  return [
    `<a href="../index.html#/">Каталог</a>`,
    `<a href="../index.html#/build">Сделать своё</a>`,
    `<a href="index.html" data-nav="docs">Документация</a>`,
    ...(showGithub ? [`<a href="${REPO_URL}" target="_blank" rel="noopener">GitHub</a>`] : []),
  ].join("\n      ")
}

export function docPage(doc: DocEntry, rendered: Rendered, options: Pick<DocsBuildOptions, "showGithub" | "assetVersion" | "loginUrl">): string {
  const t = STRINGS[doc.lang]
  const pageTitle = rendered.title || doc.title[doc.lang]
  const sidebar = DOCS.map(
    (d) => `<li><a href="${d.slug}.html"${d.slug === doc.slug ? ' aria-current="page"' : ""}>${esc(d.title.ru)}</a></li>`,
  ).join("")
  const toc = rendered.toc.length
    ? `<nav class="doc-toc" aria-labelledby="toc-title"><h2 id="toc-title">${esc(t.toc)}</h2><ol>${rendered.toc
        .map((h) => `<li><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`)
        .join("")}</ol></nav>`
    : ""
  const github = options.showGithub
    ? `<p class="doc-source"><a href="${esc(githubBlobUrl(doc.source))}" target="_blank" rel="noopener">Открыть на GitHub</a></p>`
    : ""
  return `<!doctype html>
<html lang="${doc.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(pageTitle)} · SeoMeow</title>
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="strict-origin-when-cross-origin">
<link rel="icon" type="image/png" href="../assets/seomeow-logo.png">
<link rel="preload" href="../fonts/inter-cyrillic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="../tokens.css${options.assetVersion("tokens.css")}">
<link rel="stylesheet" href="../styles.css${options.assetVersion("styles.css")}">
<script>
  (function () {
    var t = null
    try { t = new URLSearchParams(location.search).get("theme") || localStorage.getItem("seomeow-site-theme") } catch (e) {}
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t
  })()
</script>
<script src="docs.js${options.assetVersion("docs/docs.js")}" defer></script>
</head>
<body class="doc-body">
<a class="skip" href="#doc">Перейти к содержимому</a>
<header class="topbar">
  <nav class="wrap topbar-inner" aria-label="Основное меню">
    <a class="brand" href="../index.html#/" title="SeoMeow">
      <img class="brand-mark" src="../assets/seomeow-logo.png" alt="" width="40" height="40">
      <span class="brand-name">SeoMeow</span>
    </a>
    <div class="nav">
      ${navLinks(options.showGithub)}
    </div>
    <div class="nav-right">
      <a class="hdr-icon" href="../index.html#/?search" data-search aria-label="Поиск" title="Поиск" aria-keyshortcuts="Control+K Meta+K">${ICON_SEARCH}</a>
      <button type="button" class="hdr-icon hdr-theme" data-theme-toggle aria-label="Переключить тему" title="Переключить тему">${ICON_MOON}${ICON_SUN}</button>
      <a class="btn-login" href="${attr(options.loginUrl ?? DEFAULT_LOGIN_URL)}" data-login>${ICON_LOGIN}<span class="btn-login-text">Войти</span></a>
      <a class="btn-cta" href="${CONNECT_URL}" target="_blank" rel="noopener"><span>Подключить<span class="btn-cta-tail"> канал</span></span></a>
      <button type="button" class="hdr-icon nav-toggle" data-nav-toggle aria-expanded="false" aria-controls="mobile-nav" aria-label="Меню">${ICON_MENU}</button>
    </div>
  </nav>
  <div class="wrap mobile-nav" id="mobile-nav" hidden>
    ${navLinks(options.showGithub)}
    <button type="button" class="mobile-lang mobile-theme" data-theme-toggle>Переключить тему</button>
  </div>
</header>
<div class="wrap doc-layout">
  <nav class="doc-nav" aria-label="Документация"><ul role="list">${sidebar}</ul></nav>
  <main id="doc" class="doc" tabindex="-1">
    <p class="doc-back"><a class="back" href="index.html">← Документация</a></p>
    <article class="prose">
${rendered.html}
    </article>
    ${github}
  </main>
  ${toc}
</div>
<footer class="footer">
  <div class="wrap footer-inner">
    <a class="brand brand-sm" href="https://seomeow.com" target="_blank" rel="noopener"><img src="../assets/seomeow-logo.png" alt="" width="22" height="22"><span>SeoMeow</span></a>
    <span>SeoMeow Open · Apache-2.0 · без cookies и трекеров</span>
    <a href="../llms.txt">llms.txt</a>
  </div>
</footer>
</body>
</html>
`
}

/** Writes dist/docs/<slug>.html for every doc in DOCS; returns the slugs written. */
export function buildDocs(options: DocsBuildOptions): string[] {
  const dir = join(options.outDir, "docs")
  mkdirSync(dir, { recursive: true })
  const written: string[] = []
  for (const doc of DOCS) {
    const file = join(options.repoDir, doc.source)
    if (!existsSync(file)) throw new Error(`Doc ${doc.slug}: ${doc.source} not found`)
    const rendered = renderMarkdown(readFileSync(file, "utf8"), doc.source, doc.lang, options.showGithub)
    const out = join(dir, `${doc.slug}.html`)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, docPage(doc, rendered, options))
    written.push(doc.slug)
  }
  return written
}
