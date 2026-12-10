/**
 * Static pages of the translated versions, laid out the way the blog would serve them:
 *
 *   <lang>/post/<slug>/index.html   the translated post: lang/dir, canonical to itself, hreflang to
 *                                   the original, every translation and x-default, a notice with a
 *                                   link to the original, JSON-LD BlogPosting with translationOfWork
 *   <lang>/index.html               the list of translated posts
 *   <lang>/sitemap.xml              that language's sitemap, each URL with its xhtml:link alternates
 *   <lang>/llms.txt                 the llms.txt of that language (llmstxt.org allows one per subpath)
 *   sitemap-languages.xml           a sitemap index over the language sitemaps
 *   head-snippets/<slug>.html       the <link rel="alternate"> lines the ORIGINAL page needs
 *   index.html                      a local overview (not part of the blog)
 *
 * Absolute URLs use `publicBase` (by default the blog itself: https://<channel>.seomeow.com/<lang>/...);
 * links between the pages are root-relative, so `npm run serve` shows them locally.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { postUrl } from "@seomeow/sdk"

import { contentToHtml, escapeHtml } from "./html.js"
import { languageInfo } from "./langs.js"
import type { TranslatedPost } from "./translate.js"

export interface SiteContext {
  channelName: string
  /** The blog: https://<channel>.seomeow.com (originals, images). */
  blogBase: string
  /** Where the translated versions live: /<lang>/post/<slug> under it. */
  publicBase: string
  sourceLang: string
  /** Translations per target language (only the languages turned on). */
  byLang: Record<string, TranslatedPost[]>
}

const trimBase = (s: string) => s.replace(/\/+$/, "")
/** The blog has no trailing slashes (/post/<slug>, /en/ answers 308 to /en), so neither do these. */
export const localPath = (lang: string, slug: string) => `/${lang}/post/${encodeURIComponent(slug)}`
export const translatedUrl = (ctx: SiteContext, lang: string, slug: string) => `${trimBase(ctx.publicBase)}${localPath(lang, slug)}`
export const originalUrl = (ctx: SiteContext, slug: string) => postUrl(ctx.blogBase, slug)

export interface Alternate {
  hreflang: string
  href: string
}

/** Every version of a post: the original, each translation that exists, and x-default (the original). */
export function alternates(ctx: SiteContext, slug: string): Alternate[] {
  const out: Alternate[] = [{ hreflang: ctx.sourceLang, href: originalUrl(ctx, slug) }]
  for (const lang of Object.keys(ctx.byLang).sort()) {
    if (ctx.byLang[lang]!.some((t) => t.slug === slug)) out.push({ hreflang: lang, href: translatedUrl(ctx, lang, slug) })
  }
  out.push({ hreflang: "x-default", href: originalUrl(ctx, slug) })
  return out
}

const linkTags = (alts: Alternate[]) => alts.map((a) => `<link rel="alternate" hreflang="${a.hreflang}" href="${escapeHtml(a.href)}">`).join("\n")

const STYLE = `body{margin:0;font:17px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1d1d1f;background:#fff}
main{max-width:720px;margin:0 auto;padding:24px 16px 64px}img{max-width:100%;height:auto;border-radius:8px}
.notice{background:#f4f4f6;border-radius:8px;padding:10px 14px;font-size:14px;color:#444}
.demo{background:#fff4d6;border:1px solid #e8c766;border-radius:8px;padding:10px 14px;font-size:14px;margin-bottom:12px}
nav.langs{font-size:14px;margin:16px 0}nav.langs a{margin-right:12px}pre{background:#f4f4f6;padding:12px;overflow:auto;border-radius:6px}
blockquote{border-left:3px solid #ccc;margin:0;padding-left:14px;color:#444}a{color:#0a58ca}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.notice,pre{background:#222;color:#ccc}.demo{background:#3a3013;border-color:#7a6420;color:#eee}a{color:#7ab0ff}}`

function demoBanner(t: { demo: boolean; provider: string }): string {
  return t.demo
    ? `<div class="demo">Demo mode (${escapeHtml(t.provider)} provider): this text is not a real translation. Set a model key (see .env.example) for a real one. The page carries noindex.</div>\n`
    : ""
}

export function renderPost(ctx: SiteContext, t: TranslatedPost): string {
  const info = languageInfo(t.lang)
  const self = translatedUrl(ctx, t.lang, t.slug)
  const original = originalUrl(ctx, t.slug)
  const alts = alternates(ctx, t.slug)
  const image = t.preview_image ? new URL(t.preview_image, ctx.blogBase).toString() : undefined
  const ld = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: t.title,
    description: t.description,
    inLanguage: t.lang,
    url: self,
    mainEntityOfPage: self,
    datePublished: t.created_at,
    ...(t.last_modified_at ? { dateModified: t.last_modified_at } : {}),
    ...(image ? { image } : {}),
    author: { "@type": "Organization", name: ctx.channelName, url: ctx.blogBase },
    translationOfWork: { "@type": "BlogPosting", url: original, inLanguage: t.source_lang },
    ...(t.demo ? {} : { translator: { "@type": "SoftwareApplication", name: `SeoMeow translate (${t.provider})` } }),
  }
  const switcher = alts
    .filter((a) => a.hreflang !== "x-default" && a.hreflang !== t.lang)
    .map((a) => {
      const href = a.hreflang === ctx.sourceLang ? a.href : localPath(a.hreflang, t.slug)
      return `<a href="${escapeHtml(href)}" hreflang="${a.hreflang}" lang="${a.hreflang}">${escapeHtml(languageInfo(a.hreflang).native)}</a>`
    })
    .join("")
  return `<!doctype html>
<html lang="${t.lang}" dir="${info.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t.title)} - ${escapeHtml(ctx.channelName)}</title>
<meta name="description" content="${escapeHtml(t.description)}">
${t.demo ? '<meta name="robots" content="noindex">\n' : ""}<link rel="canonical" href="${escapeHtml(self)}">
${linkTags(alts)}
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(t.title)}">
<meta property="og:description" content="${escapeHtml(t.description)}">
<meta property="og:url" content="${escapeHtml(self)}">
<meta property="og:locale" content="${info.ogLocale}">
${alts
  .filter((a) => a.hreflang !== "x-default" && a.hreflang !== t.lang)
  .map((a) => `<meta property="og:locale:alternate" content="${languageInfo(a.hreflang).ogLocale}">`)
  .join("\n")}
${image ? `<meta property="og:image" content="${escapeHtml(image)}">\n` : ""}<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<style>${STYLE}</style>
</head>
<body>
<main>
${demoBanner(t)}<p class="notice">${escapeHtml(info.notice)} <a href="${escapeHtml(original)}" hreflang="${t.source_lang}" lang="${t.source_lang}">${escapeHtml(original)}</a></p>
<nav class="langs" aria-label="${escapeHtml(info.others)}">${switcher}</nav>
<article>
<h1>${escapeHtml(t.title)}</h1>
${contentToHtml(t.content, ctx.blogBase)}
</article>
<p><a href="/${t.lang}">${escapeHtml(ctx.channelName)}</a></p>
</main>
</body>
</html>
`
}

function renderLangIndex(ctx: SiteContext, lang: string, posts: TranslatedPost[]): string {
  const info = languageInfo(lang)
  const demo = posts.find((p) => p.demo)
  return `<!doctype html>
<html lang="${lang}" dir="${info.dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(ctx.channelName)} (${escapeHtml(info.native)})</title>
${demo ? '<meta name="robots" content="noindex">\n' : ""}<link rel="canonical" href="${escapeHtml(`${trimBase(ctx.publicBase)}/${lang}`)}">
<style>${STYLE}</style>
</head>
<body>
<main>
${demo ? demoBanner(demo) : ""}<h1>${escapeHtml(ctx.channelName)}</h1>
<ul>
${posts.map((p) => `<li><a href="${escapeHtml(localPath(lang, p.slug))}">${escapeHtml(p.title)}</a></li>`).join("\n")}
</ul>
</main>
</body>
</html>
`
}

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!)

export function renderSitemap(ctx: SiteContext, lang: string, posts: TranslatedPost[]): string {
  const urls = posts
    .filter((p) => !p.demo)
    .map((p) => {
      const alts = alternates(ctx, p.slug)
        .map((a) => `    <xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${xml(a.href)}"/>`)
        .join("\n")
      const mod = p.last_modified_at ?? p.created_at
      return `  <url>\n    <loc>${xml(translatedUrl(ctx, lang, p.slug))}</loc>\n${mod ? `    <lastmod>${xml(mod)}</lastmod>\n` : ""}${alts}\n  </url>`
    })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}${urls.length ? "\n" : ""}</urlset>\n`
}

function renderLlms(ctx: SiteContext, lang: string, posts: TranslatedPost[]): string {
  const info = languageInfo(lang)
  return `# ${ctx.channelName} (${info.english})\n\n> ${info.notice} ${ctx.blogBase}\n\n## Posts\n\n${posts
    .filter((p) => !p.demo)
    .map((p) => `- [${p.title.replace(/[[\]]/g, "")}](${translatedUrl(ctx, lang, p.slug)}): ${p.description.replace(/\s+/g, " ").slice(0, 200)}`)
    .join("\n")}\n`
}

export function headSnippet(ctx: SiteContext, slug: string): string {
  return `<!-- hreflang for the original page ${originalUrl(ctx, slug)}: put these lines into its <head> -->\n${linkTags(alternates(ctx, slug))}\n`
}

function renderOverview(ctx: SiteContext): string {
  const rows = Object.entries(ctx.byLang)
    .map(
      ([lang, posts]) =>
        `<h2>${escapeHtml(languageInfo(lang).native)} (${lang})</h2>\n<p><a href="/${lang}">/${lang}</a> · <a href="/${lang}/sitemap.xml">sitemap.xml</a> · <a href="/${lang}/llms.txt">llms.txt</a></p>\n<ul>\n${posts
          .map((p) => `<li><a href="${escapeHtml(localPath(lang, p.slug))}">${escapeHtml(p.title)}</a>${p.demo ? " (demo)" : ""}</li>`)
          .join("\n")}\n</ul>`,
    )
    .join("\n")
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="robots" content="noindex">\n<title>translate: local preview</title>\n<style>${STYLE}</style>\n</head>\n<body>\n<main>\n<h1>${escapeHtml(ctx.channelName)}: translated versions</h1>\n<p class="notice">Local preview of the translate extension. Originals: <a href="${escapeHtml(ctx.blogBase)}">${escapeHtml(ctx.blogBase)}</a> (${ctx.sourceLang}). <a href="/sitemap-languages.xml">sitemap-languages.xml</a></p>\n${rows}\n</main>\n</body>\n</html>\n`
}

/** Writes the whole site into `dir` (replacing what was there). Returns the written paths. */
export function writeSite(dir: string, ctx: SiteContext): string[] {
  rmSync(dir, { recursive: true, force: true })
  const files: string[] = []
  const put = (rel: string, body: string) => {
    const p = join(dir, rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, body)
    files.push(rel)
  }
  const slugs = new Set<string>()
  for (const [lang, posts] of Object.entries(ctx.byLang)) {
    posts.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
    for (const t of posts) {
      put(join(lang, "post", t.slug, "index.html"), renderPost(ctx, t))
      slugs.add(t.slug)
    }
    put(join(lang, "index.html"), renderLangIndex(ctx, lang, posts))
    put(join(lang, "sitemap.xml"), renderSitemap(ctx, lang, posts))
    put(join(lang, "llms.txt"), renderLlms(ctx, lang, posts))
  }
  for (const slug of slugs) put(join("head-snippets", `${slug}.html`), headSnippet(ctx, slug))
  const langs = Object.keys(ctx.byLang).sort()
  put(
    "sitemap-languages.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${langs.map((l) => `  <sitemap><loc>${xml(`${trimBase(ctx.publicBase)}/${l}/sitemap.xml`)}</loc></sitemap>`).join("\n")}\n</sitemapindex>\n`,
  )
  put("index.html", renderOverview(ctx))
  return files
}
