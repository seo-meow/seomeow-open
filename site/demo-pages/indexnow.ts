/**
 * demo/indexnow/: the requests the IndexNow indexer makes when a post of the Alexandr_Palchikov blog
 * is published, one per search engine. They were made by the service's own client (client-indexnow,
 * seo-meow/indexnow) against a local listener that only recorded them: no engine got them and no
 * answers are shown. The blog's key is replaced by the literal KEY. Data: data/indexnow/requests.json.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, writeDemo } from "./kit.js"

interface Req {
  engine: string
  api: string
  method: string
  url: string
  contentType: string | null
  body: unknown
}

const DIR = join(DATA_DIR, "indexnow")

export function buildIndexNowDemo(outDir: string, ext: ExtensionManifest): void {
  const s = JSON.parse(readFileSync(join(DIR, "requests.json"), "utf8")) as { savedAt: string; post: { title: string; url: string; publishedAt: string; source: string }; requests: Req[] }
  const p = s.post
  const at = `${ruDate(p.publishedAt)}, ${p.publishedAt.slice(11, 16)} UTC`
  const row = (r: Req) => {
    const u = new URL(r.url)
    const params = r.method === "GET" ? [...u.searchParams].map(([k, v]) => `${k}=${v}`).join("\n") : JSON.stringify(r.body, null, 2)
    return `<li class="req"><div class="head"><strong>${escValue(r.engine)}</strong><code class="m">${escValue(r.method)}</code><code class="api">${escValue(r.api)}</code></div><pre>${escValue(params)}</pre></li>`
  }
  const body = `<div class="flow"><section class="panel subtle post"><span class="badge muted">Пост опубликован · ${escValue(at)}</span><h2><a href="${escValue(p.url)}">${escValue(p.title)}</a></h2><p class="hint">${escValue(new URL(p.url).host)}${escValue(new URL(p.url).pathname)}</p></section><div class="arrow" aria-hidden="true"></div><section class="panel"><h2>Сразу уходит в ${s.requests.length} поисковиков</h2><ol class="reqs">${s.requests.map(row).join("")}</ol><p class="hint">KEY - на этом месте ключ блога, он хранится на сервере. Ответов поисковиков здесь нет: запросы записаны локально и никуда не отправлены.</p></section></div>`
  writeDemo(outDir, {
    ext,
    eyebrow: `${ext.name} · Работает во всех блогах`,
    h1: "Новый пост - поисковики узнают сразу",
    body,
    css: ".flow{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,2fr);gap:var(--space-4);align-items:start}.post h2{margin:var(--space-3) 0 var(--space-2)}.post h2 a{color:var(--color-heading);text-decoration:none}.arrow{width:var(--space-8);height:2px;background:var(--color-border-strong);margin-top:var(--space-12)}.reqs{list-style:none;margin:0 0 var(--space-4);padding:0;display:grid;gap:var(--space-3)}.req .head{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center;margin-bottom:var(--space-2)}.req .m{background:var(--color-accent-soft);color:var(--color-primary-text);border-radius:var(--radius-sm);padding:0 var(--space-2)}.req .api{color:var(--color-text-secondary);overflow-wrap:anywhere}.req pre{padding:var(--space-3)}@media (max-width:760px){.flow{grid-template-columns:minmax(0,1fr)}.arrow{display:none}}",
    sources: [
      { label: "Пост блога Alexandr_Palchikov", href: p.source, text: `публичный API, ${ruDate(s.savedAt)}` },
      { label: "Адреса поисковиков: indexnow.org/searchengines.json", href: "https://www.indexnow.org/searchengines.json", text: `прочитано ${ruDate(s.savedAt)}` },
      { label: "Запросы собрал клиент сервиса IndexNow (seo-meow/indexnow) на локальном приёмнике, в поисковики ничего не ушло" },
    ],
  })
}
