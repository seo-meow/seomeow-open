/**
 * demo/site-sync/: the newest posts of the Alexandr_Palchikov blog on the owner's own site. The
 * pages under data/site-sync/site/blog/ were written by the bundled Node receiver after site-sync
 * delivered the posts by signed webhook (one live run, see meta.json); posts/ is the payload it got.
 * The page frames them as example.com, the address the receiver was told to use.
 */
import { cpSync, readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, tabPanel, tabs, writeDemo } from "./kit.js"

const DIR = join(DATA_DIR, "site-sync")

export function buildSiteSyncDemo(outDir: string, ext: ExtensionManifest): void {
  const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as { blog: string; savedAt: string; site: string; posts: string[] }
  const site = new URL(meta.site).host
  const payloads = meta.posts.map((slug) => JSON.parse(readFileSync(join(DIR, "posts", `${slug}.json`), "utf8")) as { publish_mode: string; action: string; post: { title: string; slug: string; seomeow_url: string; created_at: string } })
  const items: [string, string][] = payloads.map((p, i) => [String(i), `Пост ${p.post.slug.split("-")[0]}`])
  items.push(["hook", "Вебхук"])
  const frame = (slug: string) =>
    `<div class="browser"><div class="bar"><span class="dots" aria-hidden="true"></span><code>${escValue(site)}/blog/${escValue(slug)}/</code></div><iframe src="site/blog/${escValue(slug)}/index.html" title="Пост на сайте ${escValue(site)}" sandbox></iframe></div>`
  const first = payloads.at(-1)!
  const hook = `<pre>${escValue(`POST https://${site}/api/seomeow\nX-SeoMeow-Signature: t=..., v1=...\n\n${JSON.stringify({ ...first, post: { ...first.post, content: "...", html: "...", text: "..." } }, null, 2)}`)}</pre><p class="hint">Тело сокращено: content, html и text приходят целиком.</p>`
  const body = `<section class="panel">${tabs(items, "page", "Что видно на сайте")}${payloads.map((p, i) => tabPanel("page", String(i), i === 0, frame(p.post.slug))).join("")}${tabPanel("page", "hook", false, hook)}</section>`
  writeDemo(outDir, {
    ext,
    eyebrow: `${ext.name} · Бета`,
    h1: "Посты канала у тебя на сайте",
    lead: "Каждый новый или изменённый пост приходит на твой сайт отдельной страницей.",
    body,
    css: ".browser{border:1px solid var(--color-border);border-radius:var(--radius-lg);overflow:hidden}.bar{display:flex;align-items:center;gap:var(--space-3);padding:var(--space-2) var(--space-3);background:var(--color-bg-subtle);border-bottom:1px solid var(--color-border)}.bar code{overflow-wrap:anywhere;color:var(--color-text-secondary)}.dots{width:var(--space-8);height:var(--space-3);flex:none;background:radial-gradient(circle,var(--color-border-strong) 35%,transparent 40%) 0 0/33% 100% repeat-x}iframe{display:block;width:100%;height:620px;border:0;background:var(--color-surface)}pre{max-height:620px;overflow:auto}",
    sources: [
      { label: "Посты блога Alexandr_Palchikov", href: meta.blog, text: `публичный API, ${ruDate(meta.savedAt)}` },
      { label: "Страницы записал приёмник site-sync для Node (receivers/node) после доставки подписанным вебхуком", text: `${site} - адрес, который ему дан; картинки сохранены рядом` },
    ],
  }, [])
  cpSync(join(DIR, "site"), join(outDir, "site"), { recursive: true })
}
