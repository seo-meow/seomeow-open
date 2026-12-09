/**
 * demo/rss/: the feeds of the Alexandr_Palchikov blog as the rss service returns them. The files in
 * data/rss/ were made by rss-server itself (seo-meow/rss, built from source) over a saved copy of the
 * blog's public API: RSS 2.0, Atom, JSON Feed and the page the service shows a browser that opens
 * /rss. The blog has the extension off today, so its own /rss answers 404; meta.json says so.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, tabPanel, tabs, writeDemo } from "./kit.js"

const DIR = join(DATA_DIR, "rss")

/** The saved files keep emoji as character references; the raw view shows the characters. */
const unref = (s: string) => s.replace(/&#x([0-9A-F]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))

/** Pretty JSON and line breaks between XML tags, so the raw feed reads on a phone. */
function readable(kind: "xml" | "json", raw: string): string {
  if (kind === "json") return JSON.stringify(JSON.parse(raw), null, 2)
  return raw.replace(/></g, ">\n<")
}

export function buildRssDemo(outDir: string, ext: ExtensionManifest): void {
  const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as { blog: string; savedAt: string; generatedBy: { service: string } }
  const host = new URL(meta.blog).host
  const raw = (file: string, kind: "xml" | "json") => `<pre>${escValue(unref(readable(kind, readFileSync(join(DIR, file), "utf8"))))}</pre>`
  const views: [string, string, string][] = [
    ["browser", "В браузере", `<iframe src="browser.html" title="Лента блога, как её видит браузер" sandbox></iframe>`],
    ["rss", "RSS 2.0", raw("feed.rss.xml", "xml")],
    ["atom", "Atom", raw("feed.atom.xml", "xml")],
    ["json", "JSON Feed", raw("feed.json", "json")],
  ]
  const body = `<section class="panel"><div class="feeds">${["rss", "atom", "feed.json"].map((p) => `<code>${escValue(host)}/${p}</code>`).join("")}</div>${tabs(
    views.map(([k, n]) => [k, n]),
    "feed",
    "Формат ленты",
  )}${views.map(([k, , html], i) => tabPanel("feed", k, i === 0, html, "view")).join("")}</section>`
  writeDemo(
    outDir,
    {
      ext,
      eyebrow: `${ext.name} · Бета`,
      h1: "Лента блога для читалок и ботов",
      lead: "Адрес вставляется в Feedly, Inoreader, Telegram-бот или рассылку.",
      body,
      css: `.feeds{display:flex;flex-wrap:wrap;gap:var(--space-2);margin-bottom:var(--space-4)}.feeds code{background:var(--color-bg-subtle);border:1px solid var(--color-border);border-radius:var(--radius-md);padding:var(--space-1) var(--space-2);overflow-wrap:anywhere}iframe{display:block;width:100%;height:640px;border:1px solid var(--color-border);border-radius:var(--radius-lg)}.view pre{max-height:640px;overflow:auto}@media (max-width:760px){.feeds code:not(:first-child){display:none}iframe{height:560px}}`,
      sources: [
        { label: "Посты блога Alexandr_Palchikov", href: meta.blog, text: `публичный API, сохранён ${ruDate(meta.savedAt)}` },
        { label: `Ленты и страница для браузера: ${meta.generatedBy.service}`, text: "файлы без правок руками" },
        { label: "В блоге расширение пока выключено, поэтому его собственный /rss сегодня отвечает 404" },
      ],
    },
    [{ from: join(DIR, "browser.html"), to: "browser.html" }],
  )
}
