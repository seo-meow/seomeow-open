import type { ExtensionManifest, ExtensionStatus } from "@seomeow/sdk"
import { displayName, guideFor, isCoreExtension, isDeveloperOnly } from "./guides.js"
import { CATEGORY_NAMES, type Lang, PRICING_NAMES, STATUS_NAMES, STRINGS } from "./i18n.js"

/**
 * Catalog home: toolbar (installed filter, search, status and sort menus), topic tabs,
 * curated sections and cards. Pure HTML strings, escaped, no DOM access.
 */

export interface RegistryIndex {
  schema_version: number
  count: number
  extensions: ExtensionManifest[]
}

/** Optional build-time facts that are not in the manifests (first commit date per id, from git). */
export interface SiteMeta {
  added?: Record<string, string>
}

export type Installed = "all" | "on" | "off"
export type SortKey = "featured" | "new" | "az"

export interface Filters {
  query: string
  /** Topic key (see TOPICS) or "" for all. */
  category: string
  status: ExtensionStatus | ""
  installed: Installed
  sort: SortKey
}

export const EMPTY_FILTERS: Filters = { query: "", category: "", status: "", installed: "all", sort: "featured" }
const STATUS_ORDER: ExtensionStatus[] = ["stable", "beta", "planned"]

/** Display order: the most useful for a channel owner first; the rest alphabetically. */
const FEATURED = [
  "max-export",
  "indexnow",
  "embed",
  "translate",
  "comments",
  "site-sync",
  "avatar",
  "book",
  "youtube-transcript",
  "ai-alt",
  "llms-txt",
  "sitemap",
  "ads-erid",
  "rss",
  "is-ai-ready",
  "custom-domain",
  "audio2text",
]
const rank = (id: string) => (FEATURED.includes(id) ? FEATURED.indexOf(id) : FEATURED.length)

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function extHref(id: string): string {
  return `#/ext/${encodeURIComponent(id)}`
}

declare const __SITE_BUILD__: string | undefined
const BUILD = typeof __SITE_BUILD__ === "string" ? __SITE_BUILD__ : ""

/** Manifest asset path (`site/assets/...` or https URL) → URL usable from the site page (cache-busted per build). */
export function assetUrl(path: string | undefined): string | null {
  if (!path) return null
  if (/^https:\/\//i.test(path)) return path
  if (/^site\/assets\/[a-z0-9/._-]+$/i.test(path) && !path.includes("..")) return path.slice("site/".length) + (BUILD ? `?v=${BUILD}` : "")
  return null
}

// ---------- topics (category tabs) ----------

const I = (d: string) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`

export const UI_ICONS = {
  search: I('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>'),
  filter: I('<path d="M4 6h16M7 12h10M10 18h4"/>'),
  sort: I('<path d="M7 4v16M4 7l3-3 3 3"/><path d="M17 20V4M14 17l3 3 3-3"/>'),
  check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  verified:
    '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2.5l2.4 1.8 3-.1.9 2.9 2.4 1.8-.9 2.9.9 2.9-2.4 1.8-.9 2.9-3-.1L12 21.5l-2.4-1.8-3 .1-.9-2.9-2.4-1.8.9-2.9-.9-2.9 2.4-1.8.9-2.9 3 .1z"/><path d="M8.5 12.2l2.3 2.3 4.7-4.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sun: I('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  moon: I('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'),
  close: I('<path d="M6 6l12 12M18 6L6 18"/>'),
  arrow: I('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  wrench: I('<path d="M14.5 6.5a4 4 0 0 0 5 5L13 18a2.1 2.1 0 0 1-3-3l6.5-6.5"/><path d="M14.5 6.5L17 4l3 3-2.5 2.5"/>'),
  copy: I('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'),
  paste: I('<rect x="6" y="4.5" width="12" height="16" rx="2"/><path d="M9.5 4.5V3.5h5v1M9 10h6M9 13.5h6M9 17h3"/>'),
  sparkle: I('<path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/><path d="M18.5 16.5v4M16.5 18.5h4"/>'),
  pr: I('<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a2 2 0 0 0-2-2h-4M14 5l-2 2 2 2"/>'),
}

export interface Topic {
  key: string
  label: Record<Lang, string>
  icon: string
  match: (ext: ExtensionManifest) => boolean
}

export const TOPICS: Topic[] = [
  { key: "seo", label: { ru: "SEO", en: "SEO" }, icon: UI_ICONS.search, match: (e) => e.categories.includes("seo") },
  { key: "geo", label: { ru: "GEO", en: "GEO" }, icon: UI_ICONS.sparkle, match: (e) => e.categories.includes("geo") },
  {
    key: "translate",
    label: { ru: "Перевод", en: "Translation" },
    icon: I('<path d="M4 6h8M8 4v2M10.5 6c-.6 3.5-3 6-6 7.5M6.5 9.5c1 1.6 2.5 2.8 4.5 3.5"/><path d="M13 20l3.5-8 3.5 8M14.2 17.5h4.6"/>'),
    match: (e) => /translat|перевод/.test(`${e.id} ${e.name}`.toLowerCase()),
  },
  {
    key: "comments",
    label: { ru: "Комментарии", en: "Comments" },
    icon: I('<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8l-4 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z"/>'),
    match: (e) => /comment|коммент/.test(`${e.id} ${e.name}`.toLowerCase()),
  },
  {
    key: "crossposting",
    label: { ru: "Кросспостинг", en: "Cross-posting" },
    icon: I('<path d="M4 8h13M14 5l3 3-3 3"/><path d="M20 16H7M10 13l-3 3 3 3"/>'),
    match: (e) => e.categories.includes("crossposting"),
  },
  {
    key: "embed",
    label: { ru: "На своём сайте", en: "On your site" },
    icon: I('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17M8 13.5h8M8 16h5"/>'),
    match: (e) => e.categories.includes("embed") || e.kind === "widget" || e.id === "site-sync",
  },
  {
    key: "analytics",
    label: { ru: "Аналитика", en: "Analytics" },
    icon: I('<path d="M4 20h16"/><path d="M7 16v-4M12 16V8M17 16v-7"/>'),
    match: (e) => e.categories.includes("analytics"),
  },
  {
    key: "content",
    label: { ru: "Контент", en: "Content" },
    icon: I('<path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5z"/><path d="M14 3.5v5h5M9 13h6M9 16.5h4"/>'),
    match: (e) => e.categories.includes("content"),
  },
]

const CHIP_ORDER = ["translate", "comments", "crossposting", "embed", "analytics", "geo", "seo", "content"]

// ---------- catalog logic ----------

/** Works for every connected channel with nothing to do. Per-channel state arrives with wave 2. */
export function isInstalled(ext: ExtensionManifest): boolean {
  return ext.kind === "builtin" && ext.status === "stable" && guideFor(ext).mode === "auto"
}

export function sortExtensions(list: ExtensionManifest[], lang: Lang, sort: SortKey = "featured", meta: SiteMeta = {}): ExtensionManifest[] {
  const added = (e: ExtensionManifest) => meta.added?.[e.id] ?? "9999"
  return [...list].sort((a, b) => {
    if (sort === "az") return displayName(a, lang).localeCompare(displayName(b, lang), lang)
    if (sort === "new") return added(b).localeCompare(added(a)) || rank(a.id) - rank(b.id)
    return (
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      rank(a.id) - rank(b.id) ||
      displayName(a, lang).localeCompare(displayName(b, lang), lang)
    )
  })
}

function haystack(ext: ExtensionManifest): string {
  const cats = ext.categories.flatMap((c) => [CATEGORY_NAMES.ru[c], CATEGORY_NAMES.en[c], c])
  return [ext.id, ext.name, displayName(ext, "en"), ext.description.ru, ext.description.en, ext.author.name, ...cats]
    .join(" ")
    .toLowerCase()
}

export function filterExtensions(list: ExtensionManifest[], filters: Partial<Filters>): ExtensionManifest[] {
  const f = { ...EMPTY_FILTERS, ...filters }
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean)
  const topic = TOPICS.find((t) => t.key === f.category)
  return list.filter((ext) => {
    if (topic && !topic.match(ext)) return false
    if (!topic && f.category && !ext.categories.includes(f.category as never)) return false
    if (f.status && ext.status !== f.status) return false
    if (f.installed === "on" && !isInstalled(ext)) return false
    if (f.installed === "off" && isInstalled(ext)) return false
    if (words.length === 0) return true
    const text = haystack(ext)
    return words.every((word) => text.includes(word))
  })
}

export function isFiltered(filters: Filters): boolean {
  return Boolean(filters.query || filters.category || filters.status || filters.installed !== "all" || filters.sort !== "featured")
}

/** One extension per topic, the best-ranked working one, no repeats. */
export function featured(list: ExtensionManifest[], lang: Lang): ExtensionManifest[] {
  const picked: ExtensionManifest[] = []
  const pool = sortExtensions(list.filter((e) => e.status !== "planned"), lang)
  for (const topic of TOPICS) {
    const ext = pool.find((e) => topic.match(e) && !picked.includes(e))
    if (ext) picked.push(ext)
  }
  return picked.slice(0, 4)
}

export function recentlyAdded(list: ExtensionManifest[], lang: Lang, meta: SiteMeta): ExtensionManifest[] {
  return sortExtensions(list, lang, "new", meta).slice(0, 4)
}

// ---------- cards ----------

// Monogram tiles: white letters need 4.5:1, so only AA-safe fills (primary, blue-700, indigo-600, violet-600, violet-700, blue-600).
export const MONO = ["#422ad5", "#1d4ed8", "#4f46e5", "#7c3aed", "#6d28d9", "#2563eb"]

export function iconTile(ext: ExtensionManifest, size: "sm" | "md" | "lg" = "md"): string {
  const url = assetUrl(ext.icon)
  if (url && !/^https:/i.test(url)) {
    return `<span class="ext-icon ext-icon-${size}" aria-hidden="true"><span class="ext-glyph" style="--icon:url('${esc(url)}')"></span></span>`
  }
  if (url) return `<span class="ext-icon ext-icon-${size}" aria-hidden="true"><img src="${esc(url)}" alt="" loading="lazy"></span>`
  const letters = ext.name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("")
  let hash = 0
  for (const ch of ext.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return `<span class="ext-icon ext-icon-${size} monogram" style="--tile-bg:${MONO[hash % MONO.length]}" aria-hidden="true">${esc(letters || "?")}</span>`
}

export function previewHtml(ext: ExtensionManifest, lang: Lang, eager = false): string {
  const url = assetUrl(ext.media?.[0])
  if (url) {
    return `<div class="preview"><img src="${esc(url)}" alt="" ${eager ? "" : 'loading="lazy" '}decoding="async" width="480" height="270"></div>`
  }
  return `<div class="preview preview-empty">${iconTile(ext, "lg")}<span class="preview-name">${esc(displayName(ext, lang))}</span></div>`
}

export function actionHtml(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  if (ext.status === "planned") return `<span class="act act-soon">${esc(t.actSoon)}</span>`
  if (isInstalled(ext)) return `<span class="act act-done">${UI_ICONS.check}${esc(t.actDone)}</span>`
  const label = ext.kind === "builtin" ? t.actConnect : t.actView
  return `<a class="act act-go" href="${extHref(ext.id)}" tabindex="-1">${esc(label)}</a>`
}

/**
 * Every catalog entry passed review (a PR to registry/): builtins say "by SeoMeow", community
 * extensions say "reviewed by the SeoMeow team".
 */
export function verifiedBadge(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const label = ext.kind === "builtin" ? t.bySeoMeow : t.reviewedBySeoMeow
  return `<span class="verified" title="${esc(label)}">${UI_ICONS.verified}<span class="visually-hidden">, ${esc(label)}</span></span>`
}

/**
 * The price pill: the manifest's pricing as it is, with "price to be confirmed" while the guide says
 * the price is not decided (paid: «Платно, цена уточняется»; none: «Цена уточняется»). `all`: every
 * pricing value (the extension page); the card shows only paid and undecided prices.
 */
export function priceLabel(ext: ExtensionManifest, lang: Lang, all = true): string | null {
  const t = STRINGS[lang]
  if (guideFor(ext).pricePending) return ext.pricing === "paid" ? t.pricePaidPending : ext.pricing ? null : t.pricePending
  if (!ext.pricing) return null
  if (ext.pricing === "paid") return t.paidLabel
  return all ? PRICING_NAMES[lang][ext.pricing] : null
}

/** «Для разработчиков» next to «Бета»: the extension works today only as a service a developer runs. */
export function developerPill(ext: ExtensionManifest, lang: Lang): string {
  return isDeveloperOnly(ext) ? `<span class="pill pill-dev">${esc(STRINGS[lang].developerLabel)}</span>` : ""
}

export function renderCard(ext: ExtensionManifest, lang: Lang): string {
  const t = STRINGS[lang]
  const name = displayName(ext, lang)
  const builtin = ext.kind === "builtin"
  // Chip shows the most specific topic: translation, comments, cross-posting, own site, analytics first.
  const topic = CHIP_ORDER.map((key) => TOPICS.find((tp) => tp.key === key)).find((tp) => tp?.match(ext))
  const chip = topic ? topic.label[lang] : (CATEGORY_NAMES[lang][ext.categories[0]!] ?? ext.categories[0])
  const by = builtin ? `SeoMeow · ${t.builtinLabel}` : esc(ext.author.name)
  const status = ext.status === "beta" ? `<span class="pill pill-beta">${esc(STATUS_NAMES[lang].beta)}</span>` : ""
  const priceText = priceLabel(ext, lang, false)
  const price = priceText ? `<span class="pill pill-paid">${esc(priceText)}</span>` : ""
  const dev = developerPill(ext, lang)
  const core = isCoreExtension(ext.id) ? `<span class="pill pill-core">${esc(t.coreLabel)}</span>` : ""
  const fork = ext.forked_from ? `<span class="pill pill-fork" title="${esc(`${t.forkOf} ${ext.forked_from}`)}">${esc(t.forkPill)}</span>` : ""
  return `<li class="card" data-ext-id="${esc(ext.id)}">
  ${previewHtml(ext, lang)}
  <div class="card-body">
    <div class="card-head">${iconTile(ext, "sm")}
      <div class="card-titles">
        <h3 class="card-title"><a class="card-link" href="${extHref(ext.id)}">${esc(name)}</a>${verifiedBadge(ext, lang)}</h3>
        <p class="card-by">${builtin ? esc(by) : by}${status}${dev}${core}${price}${fork}</p>
      </div>
    </div>
    <p class="card-desc">${esc(ext.description[lang])}</p>
    <div class="card-foot"><span class="chip chip-sm">${esc(chip ?? "")}</span>${actionHtml(ext, lang)}</div>
  </div>
</li>`
}

export function renderGrid(list: ExtensionManifest[], lang: Lang, className = "grid"): string {
  return `<ul class="${className}" role="list">${list.map((ext) => renderCard(ext, lang)).join("")}</ul>`
}

export function renderResults(registry: RegistryIndex, lang: Lang, filters: Filters, meta: SiteMeta = {}): string {
  const t = STRINGS[lang]
  const all = registry.extensions
  const shown = sortExtensions(filterExtensions(all, filters), lang, filters.sort, meta)
  if (shown.length === 0) {
    return `<div class="empty"><p>${esc(t.empty)}</p><div class="empty-actions"><button type="button" class="btn" data-reset>${esc(t.resetFilters)}</button><button type="button" class="btn btn-primary" data-dev-open="new">${esc(t.devOpen)}</button></div></div>`
  }
  if (isFiltered(filters)) {
    return `<p class="result-count" role="status">${esc(t.results(shown.length))}</p>${renderGrid(shown, lang)}`
  }
  const section = (title: string, sub: string, list: ExtensionManifest[]) =>
    list.length
      ? `<section class="shelf"><h2 class="shelf-title">${esc(title)}${sub ? ` <span>· ${esc(sub)}</span>` : ""}</h2>${renderGrid(list, lang)}</section>`
      : ""
  return [
    section(t.shelfFeatured, t.shelfFeaturedSub, featured(all, lang)),
    section(t.shelfNew, "", recentlyAdded(all, lang, meta)),
    section(t.shelfAll, String(all.length), shown),
  ].join("")
}

// ---------- home ----------

export function renderToolbar(registry: RegistryIndex, lang: Lang, filters: Filters): string {
  const t = STRINGS[lang]
  const all = registry.extensions
  const on = all.filter(isInstalled).length
  const seg = (value: Installed, label: string) =>
    `<button type="button" class="seg-btn" data-installed="${value}" aria-pressed="${filters.installed === value}">${esc(label)}</button>`
  const menuItem = (attr: string, value: string, label: string, current: string) =>
    `<button type="button" class="menu-item" ${attr}="${esc(value)}" aria-pressed="${current === value}">${esc(label)}${current === value ? UI_ICONS.check : ""}</button>`
  const statusMenu = [
    menuItem("data-status", "", t.all, filters.status),
    ...(["stable", "beta", "planned"] as const).map((s) => menuItem("data-status", s, STATUS_NAMES[lang][s], filters.status)),
  ].join("")
  const sortMenu = (
    [
      ["featured", t.sortFeatured],
      ["new", t.sortNew],
      ["az", t.sortAz],
    ] as const
  )
    .map(([v, l]) => menuItem("data-sort", v, l, filters.sort))
    .join("")
  const topicTab = (key: string, label: string, icon: string) => {
    const n = key ? filterExtensions(all, { category: key }).length : all.length
    return `<button type="button" class="topic" data-category="${esc(key)}" aria-pressed="${filters.category === key}">${icon}<span>${esc(label)}</span><span class="topic-n">${n}</span></button>`
  }
  return `<div class="toolbar">
  <div class="seg" role="group" aria-label="${esc(t.installedLabel)}">
    ${seg("all", t.all)}${seg("on", `${t.installedOn} ${on}`)}${seg("off", t.installedOff)}
  </div>
  <label class="search">
    <span class="visually-hidden">${esc(t.searchLabel)}</span>
    ${UI_ICONS.search}
    <input id="q" type="search" autocomplete="off" placeholder="${esc(t.searchPlaceholder)}" value="${esc(filters.query)}">
  </label>
  <details class="menu"${filters.status ? ' data-active=""' : ""}>
    <summary class="icon-btn" aria-label="${esc(t.statusLabel)}" title="${esc(t.statusLabel)}">${UI_ICONS.filter}</summary>
    <div class="menu-pop" role="group" aria-label="${esc(t.statusLabel)}">${statusMenu}</div>
  </details>
  <details class="menu"${filters.sort !== "featured" ? ' data-active=""' : ""}>
    <summary class="icon-btn" aria-label="${esc(t.sortLabel)}" title="${esc(t.sortLabel)}">${UI_ICONS.sort}</summary>
    <div class="menu-pop" role="group" aria-label="${esc(t.sortLabel)}">${sortMenu}</div>
  </details>
</div>
<nav class="topics" aria-label="${esc(t.categoryLabel)}">
  ${topicTab("", t.all, UI_ICONS.filter.replace('d="M4 6h16M7 12h10M10 18h4"', 'd="M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v6H4zM13 14h7v6h-7z"'))}
  ${TOPICS.map((tp) => topicTab(tp.key, tp.label[lang], tp.icon)).join("")}
</nav>`
}

export function renderHome(registry: RegistryIndex, lang: Lang, filters: Filters = EMPTY_FILTERS, meta: SiteMeta = {}): string {
  const t = STRINGS[lang]
  const logo = (file: string, alt: string) => `<img class="inline-logo" src="assets/${file}" alt="${esc(alt)}" width="20" height="20">`
  return `<section class="hero">
  <h1 tabindex="-1">${esc(t.heroTitle)}</h1>
  <p class="lead">${esc(t.heroLeadA)} ${logo("telegram-logo.svg", "Telegram")}Telegram${esc(t.heroLeadB)} ${logo("google-logo.svg", "Google")}Google, ${logo("yandex-logo.svg", "Яндекс")}${esc(t.yandex)}, ${logo("bing-logo.svg", "Bing")}Bing ${esc(t.heroLeadC)}</p>
  <p class="hero-tagline">${esc(t.heroTagline)}</p>
  <div class="hero-actions">
    <a class="btn btn-primary btn-lg" href="https://t.me/seomeowbot" target="_blank" rel="noopener">${esc(t.connectChannel)}</a>
    <button type="button" class="btn btn-lg" data-dev-open="new">${esc(t.devOpen)}</button>
  </div>
</section>
<div class="catalog">
  ${renderToolbar(registry, lang, filters)}
  <div id="results" aria-live="polite">${renderResults(registry, lang, filters, meta)}</div>
</div>`
}
