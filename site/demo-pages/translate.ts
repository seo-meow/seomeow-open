/**
 * demo/translate/: one real post of the Alexandr_Palchikov blog next to its English and German
 * versions. The translations were made by the translate service itself (`demo` command, model
 * openai/gpt-4o-mini via OpenRouter) and saved in data/translate/snapshot.json together with the
 * original from the public API, so the page builds offline. Both columns are rendered by the
 * service's own contentToHtml; the post's picture is saved next to the page (img/), not loaded from
 * the blog's CDN.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { contentToHtml } from "../../extensions/translate/src/html.js"
import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, tabPanel, tabs, writeDemo } from "./kit.js"

interface Node {
  type?: string
  text?: string
  url?: string
  content?: Node[]
}
interface Snapshot {
  source: string
  savedAt: string
  blog: string
  generatedBy: { command: string; provider: string; model: string; charsSentForThisPost: number; costUsd: string }
  original: { slug: string; title: string; createdAt: string; content: Node }
  translations: Record<string, { title: string; content: Node; lang: string; translated_at: string }>
}

const DIR = join(DATA_DIR, "translate")
const LANGS: [string, string][] = [
  ["en", "English"],
  ["de", "Deutsch"],
]

export function loadTranslateSnapshot(): Snapshot {
  return JSON.parse(readFileSync(join(DIR, "snapshot.json"), "utf8")) as Snapshot
}

/** The post body with its picture pointed at the copy next to the page. */
function body(content: Node, blog: string, slug: string): string {
  const id = slug.split("-")[0]
  return contentToHtml(content as never, blog).replaceAll(`${blog}/cdn/m/${id}/p.jpg`, `img/${id}.jpg`)
}

export function buildTranslateDemo(outDir: string, ext: ExtensionManifest): void {
  const s = loadTranslateSnapshot()
  const { original: o, blog } = s
  const host = new URL(blog).host
  const id = o.slug.split("-")[0]
  const column = (lang: string, title: string, html: string) =>
    `<p class="addr"><code>${escValue(host)}${lang === "ru" ? "" : `/${lang}`}/post/${escValue(o.slug)}</code></p><h2 lang="${lang}">${escValue(title)}</h2><div class="post" lang="${lang}">${html}</div>`
  const bodyHtml = `<div class="grid2"><section class="panel subtle" aria-label="Оригинал"><span class="badge muted">Оригинал · русский</span>${column("ru", o.title, body(o.content, blog, o.slug))}</section><section class="panel tr" aria-label="Перевод">${tabs(LANGS, "lang", "Язык перевода")}${LANGS.map(([lang], i) => {
    const t = s.translations[lang]!
    return tabPanel("lang", lang, i === 0, column(lang, t.title, body(t.content, blog, o.slug)))
  }).join("")}</section></div>`
  writeDemo(
    outDir,
    {
      ext,
      eyebrow: `${ext.name} · Бета`,
      h1: "Тот же пост на английском и немецком",
      body: bodyHtml,
      css: ".addr{margin:var(--space-3) 0}.addr code{color:var(--color-text-secondary);overflow-wrap:anywhere;font-size:var(--text-xs)}.post img{max-height:240px;width:auto}.tr .post img{display:none}.addr code{line-height:var(--leading-snug)}@media (max-width:760px){.tr{order:-1}}",
      sources: [
        { label: "Пост блога Alexandr_Palchikov", href: `${blog}/post/${o.slug}`, text: `опубликован ${ruDate(o.createdAt)}, сохранён из публичного API ${ruDate(s.savedAt)}` },
        { label: `Перевод: сервис translate, модель ${s.generatedBy.model}`, text: `${s.generatedBy.charsSentForThisPost} знаков на два языка, без правок руками` },
        { label: "Адреса /en/ и /de/ показывают, где страницы будут у блога; на сегодня в блоге их нет, сервис собирает их у себя" },
      ],
    },
    [{ from: join(DIR, `${id}.jpg`), to: `img/${id}.jpg` }],
  )
}
