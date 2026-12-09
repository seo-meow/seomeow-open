/**
 * demo/ads-erid/: two posts of one day in a public channel on SeoMeow (whrdata) as Telegram shows
 * them, next to its blog: the post with an ad label (erid) is not there. The data is saved in
 * data/ads-erid/snapshot.json (the t.me/s feed, the blog's sitemap.xml and llms.txt, 9 December 2026).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, writeDemo } from "./kit.js"

interface Post {
  id: number
  telegram: string
  date: string
  firstLine: string
  erid: string | null
  blog: string | null
  inSitemap: boolean
  inLlmsTxt: boolean
}

const DIR = join(DATA_DIR, "ads-erid")

export function buildAdsEridDemo(outDir: string, ext: ExtensionManifest): void {
  const s = JSON.parse(readFileSync(join(DIR, "snapshot.json"), "utf8")) as { savedAt: string; channel: string; telegram: string; blog: string; posts: Post[] }
  const time = (iso: string) => `${ruDate(iso)}, ${iso.slice(11, 16)} UTC`
  const tg = (p: Post) =>
    `<article class="item${p.erid ? " ad" : ""}"><div class="meta"><a href="${escValue(p.telegram)}">t.me/${escValue(s.channel)}/${p.id}</a><span class="hint">${escValue(time(p.date))}</span></div><p class="title">${escValue(p.firstLine)}</p>${p.erid ? `<span class="badge warn">Реклама · erid ${escValue(p.erid)}</span>` : ""}</article>`
  const blog = (p: Post) =>
    p.blog
      ? `<article class="item"><div class="meta"><a href="${escValue(p.blog)}">${escValue(new URL(p.blog).host)}/post/${p.id}</a></div><p class="title">${escValue(p.firstLine)}</p><span class="hint">В карте сайта и llms.txt</span></article>`
      : `<article class="item gone" aria-label="Пост не опубликован"><p class="title">Не опубликован</p><span class="hint">Нет страницы, нет в sitemap.xml и llms.txt. В Telegram пост остался.</span></article>`
  const body = `<div class="grid2 pair"><section class="panel subtle"><h2>Telegram</h2>${s.posts.map(tg).join("")}</section><section class="panel"><h2>Блог ${escValue(new URL(s.blog).host)}</h2>${s.posts.map(blog).join("")}</section></div>`
  writeDemo(outDir, {
    ext,
    eyebrow: `${ext.name} · Работает во всех блогах`,
    h1: "Реклама остаётся в Telegram",
    body,
    css: ".item{border:1px solid var(--color-border);border-radius:var(--radius-lg);padding:var(--space-4);margin-top:var(--space-3);background:var(--color-surface);min-height:132px}.item .meta{display:flex;justify-content:space-between;gap:var(--space-2);flex-wrap:wrap;font-size:var(--text-sm)}.item .title{font-weight:var(--weight-semibold);color:var(--color-heading);margin:var(--space-2) 0}.ad{border-color:var(--color-warning)}.gone{border-style:dashed;background:transparent;display:flex;flex-direction:column;justify-content:center}.gone .title{color:var(--color-text-secondary)}",
    sources: [
      { label: `Канал ${s.channel} в Telegram`, href: s.telegram, text: `лента t.me/s, сохранена ${ruDate(s.savedAt)}; от постов оставлена первая строка` },
      { label: `Блог ${new URL(s.blog).host}: sitemap.xml и llms.txt`, href: `${s.blog}/sitemap.xml`, text: `сохранены ${ruDate(s.savedAt)}` },
      { label: "Канал Alexandr_Palchikov не взят: в нём нет постов с маркировкой рекламы" },
    ],
  })
}
