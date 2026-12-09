/**
 * What the marketplace's "See an example" pages share (demo/<id>/ in the build). Two kits live here:
 *
 * 1. comments, avatar and embed (site/demo-pages/{comments,avatar,embed}.ts): the page shell (site
 *    tokens, light and dark, the theme from ?theme= or the site's saved choice), the base styles and
 *    the connect button. Same layout rules as demo/insights: the result first with one connect button,
 *    headings are findings, explanations in <details>, sources in one block at the bottom, the call
 *    again at the end. No external scripts, "ты", short hyphens with spaces. Exports: esc, page,
 *    BASE_CSS, connectButton, finalBlock, footerLine, sourcesBlock (Source), dateRu, plural, dec, icon.
 *
 * 2. Pages built from saved public data (site/demo-pages/<id>.ts, data in site/demo-pages/data/<id>/:
 *    translate, rss, ai-alt, audio2text, site-sync, custom-domain, ads-erid, indexnow). One rule for
 *    every page: show, don't tell. The first screen is the result and one button ("Запустить у себя"
 *    or "Подключить", the same label as on the extension page); sources go in one block at the bottom.
 *    Colours, sizes and fonts come from the site's tokens.css and fonts/ (the page lives at demo/<id>/
 *    next to them); the theme follows the system and the "Тема" button. No external scripts, no
 *    requests to other hosts when the page opens: pictures are saved next to the page. Exports:
 *    demoHtml, writeDemo (DemoPage, DemoSource), escValue, ruDate, ctaLabel, tabs, tabPanel, KIT_JS,
 *    KIT_DIR, DATA_DIR.
 *
 * Both kits had an `esc` and a `Source` of their own: the first kit keeps the names, the second one's
 * are escValue (any value, also escapes ') and DemoSource ({ label, href, text }).
 * The build adds the site's fake-door counter (fd-demo.js) to every page of both (injectDemoTracker).
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { guideFor } from "../src/guides.js"

// ---- 1. comments, avatar, embed ----

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** The extension's setup dialog in the marketplace; demo pages sit two levels below the site root. */
export const connectHref = (id: string) => `../../#/ext/${id}?open=setup`
export const extHref = (id: string) => `../../#/ext/${id}`

export const connectButton = (id: string, label = "Подключить к своему каналу") => `<a class="btn" href="${connectHref(id)}" data-connect>${esc(label)}</a>`

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"]
export const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"]
/** "8 декабря 2026" (UTC). */
export function dateRu(iso: string, year = true): string {
  const d = new Date(iso)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ""}`
}

/** 1 комментарий, 2 комментария, 5 комментариев. */
export function plural(n: number, [one, few, many]: [string, string, string]): string {
  const a = Math.abs(n) % 100
  const b = a % 10
  return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`
}

/** 1.65 -> "1,65"; 1.6 -> "1,6". */
export const dec = (x: number, digits = 2) => String(Number(x.toFixed(digits))).replace(".", ",")

export const icon = {
  check: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  miss: `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  search: `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.5 10.5 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  link: `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2.1-2.1a3 3 0 0 0-4.2-4.2l-.7.7M9.5 6.5a3 3 0 0 0-4.2 0L3.2 8.6a3 3 0 0 0 4.2 4.2l.7-.7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
}

/** Base styles: the same look as demo/insights, only site tokens. Each page adds its own. */
export const BASE_CSS = `
@font-face { font-family: "Inter"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("../../fonts/inter-cyrillic.woff2") format("woff2"); unicode-range: U+301, U+400-45F, U+490-491, U+4B0-4B1, U+2116; }
@font-face { font-family: "Inter"; font-style: normal; font-weight: 100 900; font-display: swap; src: url("../../fonts/inter-latin.woff2") format("woff2"); unicode-range: U+0-FF, U+131, U+152-153, U+2000-206F, U+2212; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--color-bg-subtle); color: var(--color-text); font: var(--weight-normal) var(--text-base) / var(--leading-normal) var(--font-sans); -webkit-font-smoothing: antialiased; }
main { max-width: 760px; margin: 0 auto; padding: var(--space-6) var(--space-4) var(--space-16); }
a { color: var(--color-link); text-underline-offset: 2px; transition: opacity var(--duration-base) var(--ease-standard); }
a:hover { opacity: .8; }
a:focus-visible, .btn:focus-visible, summary:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: var(--radius-sm); }
p { margin: 0; }
mark { background: var(--color-warning-soft); color: inherit; border-radius: 3px; padding: 0 2px; }
code, pre { font-family: var(--font-mono); }
.kicker { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; font-size: var(--text-xs); color: var(--color-text-muted); margin: 0 0 var(--space-4); }
.kicker a { color: inherit; }
.pill { display: inline-flex; align-items: center; height: 22px; padding: 0 var(--space-2); border-radius: var(--radius-full); background: var(--color-accent-soft); color: var(--color-link); font-weight: var(--weight-semibold); }
h1 { font-size: var(--text-4xl); line-height: 1.08; letter-spacing: -0.03em; font-weight: var(--weight-extrabold); color: var(--color-heading); margin: 0 0 var(--space-5); text-wrap: balance; }
h1 em { font-style: normal; color: var(--color-primary-text); display: block; }
h2 { font-size: var(--text-xl); line-height: 1.2; letter-spacing: -0.02em; color: var(--color-heading); margin: 0 0 var(--space-4); text-wrap: balance; }
section { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-xl); padding: var(--space-5); margin-top: var(--space-4); }
.nums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
.nums li { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-3); }
.nums b { display: block; font-size: var(--text-2xl); line-height: 1.15; font-weight: var(--weight-extrabold); color: var(--color-heading); letter-spacing: -0.025em; font-variant-numeric: tabular-nums; }
.nums span { display: block; font-size: var(--text-sm); color: var(--color-text-secondary); line-height: 1.35; margin-top: var(--space-1); }
.cta { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-5); }
.btn { display: inline-flex; align-items: center; justify-content: center; height: var(--control-h-lg); padding: 0 var(--space-5); border-radius: var(--radius-md); background: var(--color-primary); color: var(--color-on-primary); font-size: var(--text-base); font-weight: var(--weight-semibold); text-decoration: none; box-shadow: var(--shadow-primary); transition: background-color var(--duration-base) var(--ease-standard); }
.btn:hover { background: var(--color-primary-hover); opacity: 1; }
.cta .alt { font-size: var(--text-sm); color: var(--color-text-secondary); }
details { margin-top: var(--space-4); font-size: var(--text-sm); color: var(--color-text-secondary); }
summary { cursor: pointer; color: var(--color-text-muted); width: fit-content; }
details > p, details > ul, details > pre { margin-top: var(--space-2); }
details ul { padding-left: var(--space-5); }
pre { background: var(--color-surface-2); border: 1px solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-3) var(--space-4); overflow: auto; font-size: var(--text-xs); line-height: 1.5; color: var(--color-text); max-height: 420px; white-space: pre; }
.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0 0 var(--space-4); padding: 0; list-style: none; }
.chips li { font-size: var(--text-sm); font-weight: var(--weight-semibold); padding: 2px var(--space-3); border-radius: var(--radius-full); background: var(--color-accent-soft); color: var(--color-link); }
.yes, .no { display: flex; gap: var(--space-2); align-items: flex-start; }
.yes svg { color: var(--color-success); flex: none; margin-top: 4px; }
.no svg { color: var(--color-danger); flex: none; margin-top: 4px; }
.final { text-align: center; }
.final h2 { font-size: var(--text-2xl); margin-bottom: var(--space-4); }
.final .cta { justify-content: center; margin-top: 0; }
.sources { font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-6); }
.sources h2 { font-size: var(--text-sm); color: var(--color-text-secondary); margin: 0 0 var(--space-2); }
.sources ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 2px; overflow-wrap: anywhere; }
footer { font-size: var(--text-xs); color: var(--color-text-muted); margin-top: var(--space-6); text-align: center; }
@media (max-width: 639px) {
  main { padding-top: var(--space-4); }
  h1 { font-size: var(--text-3xl); }
  section { padding: var(--space-4); }
  .nums { gap: var(--space-2); }
  .nums li { padding: var(--space-2); }
  .nums b { font-size: var(--text-xl); }
  .nums span { font-size: var(--text-xs); }
  .btn { width: 100%; height: 48px; }
}
@media (prefers-reduced-motion: reduce) { * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; } }
`

/** The theme the site saved (or ?theme=), before the first paint; the system theme otherwise. */
export const THEME_SCRIPT = `<script>(function () { var t; try { t = new URLSearchParams(location.search).get("theme") || localStorage.getItem("seomeow-site-theme") } catch (e) {} if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t) })()</script>`

export interface Source {
  name: string
  url?: string
  what: string
}

export const sourcesBlock = (items: Source[], tail?: string) =>
  `<div class="sources" id="sources"><h2>Откуда данные</h2><ul>${items.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}">${esc(s.name)}</a>` : esc(s.name)}: ${esc(s.what)}</li>`).join("")}${tail ? `<li>${esc(tail)}</li>` : ""}</ul></div>`

export const finalBlock = (id: string, heading: string, label?: string) =>
  `<section class="final" aria-labelledby="h-final"><h2 id="h-final">${esc(heading)}</h2><div class="cta">${connectButton(id, label)}</div></section>`

export const footerLine = (id: string, name: string) =>
  `<footer>SeoMeow · пример расширения «${esc(name)}» · <a href="${extHref(id)}">Страница расширения</a></footer>`

export function page({ title, css, body, head = "" }: { title: string; css: string; body: string; head?: string }): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
${THEME_SCRIPT}
<link rel="stylesheet" href="../../tokens.css">
<style>${BASE_CSS}${css}</style>
${head}</head>
<body>
<main>
${body}
</main>
</body>
</html>
`
}

// ---- 2. pages from saved public data ----

export const KIT_DIR = dirname(fileURLToPath(import.meta.url))
export const DATA_DIR = join(KIT_DIR, "data")

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }
export const escValue = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!)

/** "9 декабря 2026" from an ISO date. */
export function ruDate(iso: string): string {
  const months = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"]
  const d = new Date(iso)
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

export interface DemoSource {
  /** What it is: "Пост блога", "Перевод: модель openai/gpt-4o-mini". */
  label: string
  /** A public address, when there is one. */
  href?: string
  /** Extra words after the label (a date, a command). */
  text?: string
}

export interface DemoPage {
  ext: ExtensionManifest
  /** Small line above the heading: "Перевод блога · Бета". */
  eyebrow: string
  h1: string
  /** One short line under the heading, at most. */
  lead?: string
  /** The result itself. */
  body: string
  sources: DemoSource[]
  css?: string
}

/** The button label the extension page uses for the same action. */
export function ctaLabel(ext: ExtensionManifest): string {
  return guideFor(ext).developer ? "Запустить у себя" : "Подключить"
}

const CSS = `
@font-face{font-family:Inter;src:url(../../fonts/inter-cyrillic.woff2) format('woff2');font-weight:100 900;font-display:swap;unicode-range:U+0400-052F}
@font-face{font-family:Inter;src:url(../../fonts/inter-latin.woff2) format('woff2');font-weight:100 900;font-display:swap}
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg);color:var(--color-text);font-family:var(--font-sans);font-size:var(--text-base);line-height:var(--leading-normal)}
a{color:var(--color-link);overflow-wrap:anywhere}
img{max-width:100%;height:auto}
button,a.cta{font:inherit;min-height:var(--control-h);border-radius:var(--radius-md);padding:var(--space-2) var(--space-4);cursor:pointer}
button{background:var(--color-surface);border:1px solid var(--color-border-strong);color:var(--color-text)}
button:hover{border-color:var(--color-primary-text)}
button:focus-visible,a:focus-visible,summary:focus-visible,[tabindex]:focus-visible{outline:var(--focus-width) solid var(--color-focus);outline-offset:var(--focus-offset)}
.top{display:flex;justify-content:space-between;align-items:center;gap:var(--space-4);padding:var(--space-4) var(--gutter-md);border-bottom:1px solid var(--color-border)}
.top a{text-decoration:none;font-weight:var(--weight-bold);color:var(--color-text)}
main{max-width:var(--container);margin:auto;padding:var(--space-8) var(--gutter-md) var(--space-12)}
.intro{display:flex;justify-content:space-between;align-items:end;gap:var(--space-6);margin-bottom:var(--space-8)}
.eyebrow{font-size:var(--text-sm);color:var(--color-text-secondary)}
h1{font-size:var(--text-4xl);line-height:var(--leading-tight);letter-spacing:var(--tracking-tight);color:var(--color-heading);margin:var(--space-2) 0 var(--space-3)}
h2{font-size:var(--text-lg);color:var(--color-heading);margin:0 0 var(--space-3)}
h3{font-size:var(--text-base);color:var(--color-heading);margin:0 0 var(--space-2)}
p{margin:0 0 var(--space-3)}
.lead{color:var(--color-text-secondary);margin:0}
.cta{display:inline-flex;align-items:center;background:var(--color-primary);color:var(--color-on-primary);text-decoration:none;font-weight:var(--weight-semibold);white-space:nowrap}
.cta:hover{background:var(--color-primary-hover)}
.panel{min-width:0;background:var(--color-surface);border:1px solid var(--color-border);border-radius:var(--radius-2xl);padding:var(--space-6)}
.subtle{background:var(--color-bg-subtle)}
.hint{color:var(--color-text-secondary);font-size:var(--text-sm)}
.grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--space-6);align-items:start}
.tabs{display:flex;flex-wrap:wrap;gap:var(--space-2);margin:0 0 var(--space-4)}
.tabs button{font-size:var(--text-sm);padding:var(--space-2) var(--space-3)}
.tabs button[aria-selected=true]{background:var(--color-primary);color:var(--color-on-primary);border-color:var(--color-primary)}
.badge{display:inline-block;border-radius:var(--radius-full);font-size:var(--text-xs);font-weight:var(--weight-semibold);padding:var(--space-1) var(--space-3);background:var(--color-success-soft);color:var(--color-success)}
.badge.warn{background:var(--color-warning-soft);color:var(--color-warning)}
.badge.muted{background:var(--color-bg-subtle);color:var(--color-text-secondary)}
pre,code{font-family:var(--font-mono);font-size:var(--text-sm)}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--color-bg-subtle);border:1px solid var(--color-border);border-radius:var(--radius-lg);padding:var(--space-4);line-height:var(--leading-relaxed)}
.post{font-size:var(--text-base);line-height:var(--leading-relaxed);overflow-wrap:anywhere}
.post p{margin:0 0 var(--space-3)}
.post img{border-radius:var(--radius-lg);display:block;margin:0 0 var(--space-4)}
.sources{margin-top:var(--space-12);padding-top:var(--space-6);border-top:1px solid var(--color-border);font-size:var(--text-sm);color:var(--color-text-secondary)}
.sources h2{font-size:var(--text-sm);color:var(--color-text-secondary)}
.sources ul{margin:0;padding-left:var(--space-5)}
.sources li{margin:0 0 var(--space-1)}
@media (max-width:760px){
  .intro{flex-direction:column;align-items:flex-start;gap:var(--space-4)}
  .grid2{grid-template-columns:minmax(0,1fr)}
  h1{font-size:var(--text-3xl)}
  main{padding-top:var(--space-6)}
  .panel{padding:var(--space-4)}
}
`

/** Tabs ([role=tab] with aria-controls) and the theme button. Shared by every page. */
export const KIT_JS = `for (const list of document.querySelectorAll('[role=tablist]')) {
  const tabs = [...list.querySelectorAll('[role=tab]')]
  const select = (tab) => {
    for (const t of tabs) {
      const on = t === tab
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      const panel = document.getElementById(t.getAttribute('aria-controls'))
      if (panel) panel.hidden = !on
    }
  }
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab))
    tab.addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const i = tabs.indexOf(tab)
      const next = e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs.at(-1) : tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]
      select(next)
      next.focus()
    })
  }
}
document.getElementById('theme')?.addEventListener('click', () => {
  const root = document.documentElement
  const dark = root.dataset.theme === 'dark' || (!root.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches)
  root.dataset.theme = dark ? 'light' : 'dark'
})
`

/** A tab strip: `tabs([["en", "English"], ...], "lang")` makes buttons for panels `<prefix>-<key>`. */
export function tabs(items: [string, string][], prefix: string, label: string): string {
  return `<div class="tabs" role="tablist" aria-label="${escValue(label)}">${items
    .map(([key, name], i) => `<button type="button" role="tab" id="tab-${prefix}-${key}" aria-controls="${prefix}-${key}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${escValue(name)}</button>`)
    .join("")}</div>`
}

/** The panel a tab opens; the first is visible. */
export function tabPanel(prefix: string, key: string, first: boolean, html: string, cls = ""): string {
  return `<div role="tabpanel" id="${prefix}-${key}" aria-labelledby="tab-${prefix}-${key}" tabindex="0"${cls ? ` class="${cls}"` : ""}${first ? "" : " hidden"}>${html}</div>`
}

export function demoHtml(p: DemoPage): string {
  const name = p.ext.name
  const cta = `<a class="cta" href="../../#/ext/${encodeURIComponent(p.ext.id)}?open=setup">${escValue(ctaLabel(p.ext))}</a>`
  const sources = p.sources
    .map((s) => `<li>${s.href ? `<a href="${escValue(s.href)}">${escValue(s.label)}</a>` : escValue(s.label)}${s.text ? ` - ${escValue(s.text)}` : ""}</li>`)
    .join("")
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${escValue(name)} - пример SeoMeow</title><link rel="stylesheet" href="../../tokens.css"><style>${CSS}${p.css ?? ""}</style><script src="kit.js" defer></script></head><body><header class="top"><a href="../../#/ext/${encodeURIComponent(p.ext.id)}">SeoMeow / ${escValue(name)}</a><button type="button" id="theme" aria-label="Переключить тему">Тема</button></header><main><div class="intro"><div><div class="eyebrow">${escValue(p.eyebrow)}</div><h1>${escValue(p.h1)}</h1>${p.lead ? `<p class="lead">${escValue(p.lead)}</p>` : ""}</div>${cta}</div>${p.body}<footer class="sources"><h2>Источники</h2><ul>${sources}</ul></footer></main></body></html>`
}

/** Writes demo/<id>/index.html, kit.js and the listed files (copied from the data folder). */
export function writeDemo(outDir: string, p: DemoPage, files: { from: string; to: string }[] = []): void {
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, "index.html"), demoHtml(p))
  writeFileSync(join(outDir, "kit.js"), KIT_JS)
  for (const f of files) {
    mkdirSync(dirname(join(outDir, f.to)), { recursive: true })
    copyFileSync(f.from, join(outDir, f.to))
  }
}
