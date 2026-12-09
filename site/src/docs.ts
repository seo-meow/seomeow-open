/**
 * Repository docs built into the site as pages (site/dist/docs/<slug>.html) by site/scripts/docs.ts.
 * The site links to these pages, not to GitHub: the repository may be private, and a file may
 * exist only on a branch. "Open on GitHub" under each page is optional (SHOW_GITHUB_LINKS).
 */

export interface DocEntry {
  slug: string
  /** Path in the repository. */
  source: string
  /** Short name for the docs index and the sidebar. */
  title: { ru: string; en: string }
  /** Language of the text. */
  lang: "ru" | "en"
}

export const DOCS: readonly DocEntry[] = [
  { slug: "index", source: "docs/README.md", title: { ru: "Документация", en: "Docs" }, lang: "ru" },
  { slug: "start-here", source: "docs/oss/START-HERE.md", title: { ru: "С чего начать контрибьютору", en: "Start here (contributors)" }, lang: "ru" },
  { slug: "extensions", source: "docs/extensions/README.md", title: { ru: "Расширения: статус и документы", en: "Extensions: status and docs" }, lang: "ru" },
  { slug: "block-starter", source: "templates/block-starter/README.md", title: { ru: "Блок на блоге за минуту", en: "Blog block in a minute" }, lang: "ru" },
  { slug: "extension-guide", source: "templates/extension/README.md", title: { ru: "Расширение за 15 минут", en: "Extension in 15 minutes" }, lang: "ru" },
  { slug: "publish-your-version", source: "docs/publish-your-version.md", title: { ru: "Как выпустить свою версию для других", en: "Release your version for others" }, lang: "ru" },
  { slug: "mcp", source: "docs/mcp.md", title: { ru: "MCP-сервер", en: "MCP server" }, lang: "ru" },
  { slug: "embed", source: "docs/embed.md", title: { ru: "Канал на вашем сайте", en: "Channel on your site" }, lang: "ru" },
  { slug: "extension-embed", source: "docs/extensions/embed.md", title: { ru: "Расширение embed", en: "Extension: embed" }, lang: "ru" },
  { slug: "extension-rss", source: "docs/extensions/rss.md", title: { ru: "Расширение rss", en: "Extension: rss" }, lang: "ru" },
  { slug: "extension-indexnow", source: "docs/extensions/indexnow.md", title: { ru: "Расширение indexnow", en: "Extension: indexnow" }, lang: "ru" },
  { slug: "extension-youtube-transcript", source: "docs/extensions/youtube-transcript.md", title: { ru: "Расширение youtube-transcript", en: "Extension: youtube-transcript" }, lang: "ru" },
  { slug: "extension-ai-alt", source: "docs/extensions/ai-alt.md", title: { ru: "Расширение ai-alt", en: "Extension: ai-alt" }, lang: "ru" },
  { slug: "extension-insights", source: "docs/extensions/insights.md", title: { ru: "Расширение insights", en: "Extension: insights" }, lang: "ru" },
  { slug: "extension-max-export", source: "docs/extensions/max-export.md", title: { ru: "Расширение max-export", en: "Extension: max-export" }, lang: "ru" },
  { slug: "extension-is-ai-ready", source: "docs/extensions/is-ai-ready.md", title: { ru: "Расширение is-ai-ready", en: "Extension: is-ai-ready" }, lang: "ru" },
  { slug: "extension-sitemap", source: "docs/extensions/sitemap.md", title: { ru: "Расширение sitemap", en: "Extension: sitemap" }, lang: "ru" },
  { slug: "extension-llms-txt", source: "docs/extensions/llms-txt.md", title: { ru: "Расширение llms-txt", en: "Extension: llms-txt" }, lang: "ru" },
  { slug: "extension-ads-erid", source: "docs/extensions/ads-erid.md", title: { ru: "Расширение ads-erid", en: "Extension: ads-erid" }, lang: "ru" },
  { slug: "extension-comments", source: "docs/extensions/comments.md", title: { ru: "Расширение comments", en: "Extension: comments" }, lang: "ru" },
  { slug: "extension-site-sync", source: "docs/extensions/site-sync.md", title: { ru: "Расширение site-sync", en: "Extension: site-sync" }, lang: "ru" },
  { slug: "extension-custom-domain", source: "docs/extensions/custom-domain.md", title: { ru: "Расширение custom-domain", en: "Extension: custom-domain" }, lang: "ru" },
  { slug: "extension-translate", source: "docs/extensions/translate.md", title: { ru: "Расширение translate", en: "Extension: translate" }, lang: "ru" },
  { slug: "extension-book", source: "docs/extensions/book.md", title: { ru: "Расширение book", en: "Extension: book" }, lang: "ru" },
  { slug: "extension-avatar", source: "docs/extensions/avatar.md", title: { ru: "Расширение avatar", en: "Extension: avatar" }, lang: "ru" },
  { slug: "extension-audio2text", source: "docs/extensions/audio2text.md", title: { ru: "Расширение audio2text", en: "Extension: audio2text" }, lang: "ru" },
  { slug: "extension-crosspost", source: "docs/extensions/crosspost.md", title: { ru: "Расширение crosspost", en: "Extension: crosspost" }, lang: "ru" },
  { slug: "extension-jobs", source: "docs/extensions/jobs.md", title: { ru: "Расширение jobs", en: "Extension: jobs" }, lang: "ru" },
  { slug: "create-extension", source: "packages/create-extension/README.md", title: { ru: "create-seomeow-extension", en: "create-seomeow-extension" }, lang: "ru" },
  { slug: "rfc-0001", source: "docs/rfc/0001-extensions-repos-and-isolation.md", title: { ru: "RFC 0001: репозитории расширений и изоляция ядра", en: "RFC 0001: extension repos and core isolation" }, lang: "ru" },
  { slug: "rfc-0002", source: "docs/rfc/0002-developer-mode-and-runtime.md", title: { ru: "RFC 0002: режим разработчика и блоки на блоге", en: "RFC 0002: developer mode and blog blocks" }, lang: "ru" },
  { slug: "agents", source: "AGENTS.md", title: { ru: "AGENTS.md", en: "AGENTS.md" }, lang: "en" },
  { slug: "contributing", source: "CONTRIBUTING.md", title: { ru: "Участие в проекте", en: "Contributing" }, lang: "ru" },
  { slug: "design-system", source: "docs/design-system.md", title: { ru: "Дизайн-система", en: "Design system" }, lang: "ru" },
  { slug: "overview", source: "README.md", title: { ru: "О проекте", en: "About (Russian)" }, lang: "ru" },
  { slug: "overview-en", source: "README.en.md", title: { ru: "О проекте (English)", en: "About" }, lang: "en" },
  { slug: "mcp-package", source: "packages/mcp/README.md", title: { ru: "@seomeow/mcp", en: "@seomeow/mcp" }, lang: "en" },
  { slug: "embed-package", source: "packages/embed/README.md", title: { ru: "@seomeow/embed", en: "@seomeow/embed" }, lang: "en" },
  { slug: "security", source: "SECURITY.md", title: { ru: "Безопасность", en: "Security" }, lang: "ru" },
  { slug: "code-of-conduct", source: "CODE_OF_CONDUCT.md", title: { ru: "Кодекс поведения", en: "Code of conduct" }, lang: "ru" },
]

export type DocSlug =
  | "index"
  | "start-here"
  | "extensions"
  | "block-starter"
  | "extension-guide"
  | "publish-your-version"
  | "mcp"
  | "embed"
  | "extension-embed"
  | "extension-rss"
  | "extension-indexnow"
  | "extension-youtube-transcript"
  | "extension-ai-alt"
  | "extension-insights"
  | "extension-max-export"
  | "extension-is-ai-ready"
  | "extension-sitemap"
  | "extension-llms-txt"
  | "extension-ads-erid"
  | "extension-comments"
  | "extension-site-sync"
  | "extension-custom-domain"
  | "extension-translate"
  | "extension-book"
  | "extension-avatar"
  | "extension-audio2text"
  | "extension-crosspost"
  | "extension-jobs"
  | "create-extension"
  | "rfc-0001"
  | "rfc-0002"
  | "agents"
  | "contributing"
  | "design-system"
  | "overview"
  | "overview-en"
  | "mcp-package"
  | "embed-package"
  | "security"
  | "code-of-conduct"

let distBase = ""

/**
 * Where the built site (dist/) is, relative to the page or absolute. The app sets it from the URL
 * of app.js, which sits in dist/, so links work from dist/index.html and from the dev entry
 * (site/index.html loading dist/app.js) alike. Default "": the page itself is in dist/.
 */
export function setDistBase(base: string): void {
  distBase = base === "" || base.endsWith("/") ? base : `${base}/`
}

/** A file of the built site, e.g. distHref("manifests/rss.yaml"). */
export function distHref(path: string): string {
  return `${distBase}${path}`
}

export function docHref(slug: DocSlug, anchor = ""): string {
  return distHref(`docs/${slug}.html${anchor ? `#${anchor}` : ""}`)
}

/** The doc built from a repository path, if any (e.g. "docs/mcp.md"). */
export function docForSource(source: string): DocEntry | undefined {
  return DOCS.find((d) => d.source === source)
}

/** Source of an extension's own doc: docs/extensions/<id>.md. */
export const extensionDocSource = (id: string) => `docs/extensions/${id}.md`

/** The built doc of one extension (docs/extensions/<id>.md listed in DOCS), if it has one. */
export function extensionDoc(id: string): DocEntry | undefined {
  return docForSource(extensionDocSource(id))
}

/** Link to the built doc of one extension, or null when it has none. */
export function extensionDocHref(id: string): string | null {
  const doc = extensionDoc(id)
  return doc ? distHref(`docs/${doc.slug}.html`) : null
}
