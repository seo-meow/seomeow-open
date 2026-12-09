/**
 * demo/audio2text/: two voice posts of the Alexandr_Palchikov blog with the transcript block the
 * audio2text service writes under the post. The service found the recordings through the public API
 * and the blog CDN and transcribed them with local whisper.cpp (no key, no cost); the blocks and the
 * stored transcripts are saved in data/audio2text/ as the service wrote them. The blocks are shown
 * open; the recordings themselves stay on the blog (links), nothing is loaded when the page opens.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import type { ExtensionManifest } from "../../packages/sdk/src/manifest.js"
import { DATA_DIR, escValue, ruDate, tabPanel, tabs, writeDemo } from "./kit.js"

const DIR = join(DATA_DIR, "audio2text")
const POSTS = [199, 192]

interface Transcript {
  number: number
  title: string
  postUrl: string
  createdAt: string
  durationSec: number
  model: string
}

const duration = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`

export function buildAudio2textDemo(outDir: string, ext: ExtensionManifest): void {
  const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as { blog: string; savedAt: string }
  const items = POSTS.map((n) => ({
    t: JSON.parse(readFileSync(join(DIR, `transcript-${n}.json`), "utf8")) as Transcript,
    block: readFileSync(join(DIR, `block-${n}.html`), "utf8").replace('<details class="seomeow-transcript"', '<details open class="seomeow-transcript"'),
  }))
  const post = ({ t, block }: (typeof items)[number]) =>
    `<article class="panel"><p class="hint">${escValue(ruDate(t.createdAt))}</p><h2><a href="${escValue(t.postUrl)}">${escValue(t.title)}</a></h2><a class="voice" href="${escValue(t.postUrl)}"><span class="play" aria-hidden="true"></span><span class="wave" aria-hidden="true"></span><span>Голосовое · ${escValue(duration(t.durationSec))}</span></a>${block}</article>`
  const body = `${tabs(items.map(({ t }) => [String(t.number), t.title.replace(/\.$/, "")]), "post", "Пост")}${items.map((it, i) => tabPanel("post", String(it.t.number), i === 0, post(it))).join("")}`
  writeDemo(outDir, {
    ext,
    eyebrow: `${ext.name} · Бета`,
    h1: "Голосовое, которое можно прочитать",
    body,
    css: `article h2 a{color:var(--color-heading);text-decoration:none}.voice{display:flex;align-items:center;gap:var(--space-3);padding:var(--space-3) var(--space-4);border-radius:var(--radius-full);background:var(--color-bg-subtle);border:1px solid var(--color-border);color:var(--color-text);text-decoration:none;max-width:420px;margin:var(--space-2) 0 var(--space-5);font-size:var(--text-sm)}.play{width:var(--space-8);height:var(--space-8);border-radius:var(--radius-full);background:var(--color-primary);flex:none;clip-path:circle(50%)}.wave{flex:1;height:var(--space-5);background:repeating-linear-gradient(90deg,var(--color-border-strong) 0 3px,transparent 3px 7px);border-radius:var(--radius-sm)}
.seomeow-transcript{background:var(--color-bg-subtle);border:1px solid var(--color-border);border-radius:var(--radius-lg);padding:var(--space-4) var(--space-5)}.seomeow-transcript summary{cursor:pointer;font-weight:var(--weight-semibold);color:var(--color-heading);margin-bottom:var(--space-3)}.seomeow-transcript p{margin:0 0 var(--space-3);line-height:var(--leading-relaxed)}.seomeow-transcript__time{color:var(--color-text-secondary);font-size:var(--text-xs);font-variant-numeric:tabular-nums;margin-right:var(--space-2)}.seomeow-transcript__note{color:var(--color-text-secondary);font-size:var(--text-sm)}`,
    sources: [
      { label: "Голосовые посты блога Alexandr_Palchikov", href: meta.blog, text: `публичный API и CDN блога, ${ruDate(meta.savedAt)}` },
      { label: `Расшифровка: сервис audio2text, локальный whisper.cpp (${items[0]!.t.model})`, text: "без ключа и без оплаты, текст без правок руками" },
    ],
  })
}
