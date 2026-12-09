/**
 * demo/ai-alt/: two pictures of the Alexandr_Palchikov blog and what a screen reader or a search
 * engine gets for each: the description ai-alt wrote (post 158) and the blog's generic caption where
 * there is none (post 203; the task that writes descriptions is paused since January 2026). The alt
 * texts are the blog's own answers, saved in data/ai-alt/snapshot.json; the pictures are copies.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, writeDemo } from "./kit.js"

interface Img {
  slug: string
  title: string
  createdAt: string
  file: string
  resources: string
  alt: string | null
  pageAlt: string
}

const DIR = join(DATA_DIR, "ai-alt")

export function buildAiAltDemo(outDir: string, ext: ExtensionManifest): void {
  const s = JSON.parse(readFileSync(join(DIR, "snapshot.json"), "utf8")) as { blog: string; savedAt: string; images: Img[] }
  const card = (i: Img) => `<figure class="panel${i.alt ? "" : " subtle"}"><img src="img/${escValue(i.file)}" alt="${escValue(i.pageAlt)}" width="900" height="${i.alt ? 675 : 1195}"><figcaption><span class="badge${i.alt ? "" : " muted"}">${i.alt ? "Описание от ИИ" : "Без описания"}</span><p class="said">«${escValue(i.pageAlt)}»</p><p class="hint">Так картинку слышит программа экранного доступа и читает поисковик. <a href="${escValue(s.blog)}/post/${escValue(i.slug)}">Пост от ${escValue(ruDate(i.createdAt))}</a></p></figcaption></figure>`
  writeDemo(
    outDir,
    {
      ext,
      eyebrow: `${ext.name} · Бета`,
      h1: "Что видно в картинке без глаз",
      body: `<div class="grid2">${s.images.map(card).join("")}</div>`,
      css: "figure{margin:0}figure img{display:block;width:100%;max-height:360px;object-fit:cover;border-radius:var(--radius-lg);margin-bottom:var(--space-4)}.said{font-size:var(--text-xl);font-weight:var(--weight-semibold);color:var(--color-heading);line-height:var(--leading-snug);margin:var(--space-3) 0}",
      sources: [
        { label: "Описания картинок: публичный API блога Alexandr_Palchikov", href: s.images[0]!.resources, text: `и атрибут alt на страницах постов, сохранено ${ruDate(s.savedAt)}` },
        { label: "Новые описания не создаются с января 2026: из 32 проверенных картинок блога описание есть у одной, остальные получают «Фотография поста»" },
      ],
    },
    s.images.map((i) => ({ from: join(DIR, i.file), to: `img/${i.file}` })),
  )
}
