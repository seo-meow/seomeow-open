/**
 * What the blog would show: a transcript block under the post (server HTML, `<details>` like the
 * YouTube transcript block, the text in the page HTML even when collapsed), schema.org JSON-LD
 * (`AudioObject` / `VideoObject` with `transcript`, attached to the post's `BlogPosting` by its
 * address), and the resource the public API would answer once the backend stores transcripts
 * (`TgMediaResource`, the shape proposed in docs/extensions/audio2text.md).
 *
 * Everything from a post or an engine is escaped; a demo text gets a demo label and no JSON-LD,
 * so search engines never see a made-up transcript.
 */
import type { MediaKind } from "./media.js"
import type { Segment } from "./stt.js"
import { clock, joinPieces } from "./stt.js"
import type { TranscriptRecord } from "./store.js"

const KIND_LABEL: Record<MediaKind, { ru: string; schema: "AudioObject" | "VideoObject" }> = {
  voice: { ru: "Расшифровка голосового", schema: "AudioObject" },
  audio: { ru: "Расшифровка аудио", schema: "AudioObject" },
  video_note: { ru: "Расшифровка кружка", schema: "VideoObject" },
  video: { ru: "Расшифровка видео", schema: "VideoObject" },
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

/** Segments joined into paragraphs: a new one after a pause of 1.5 s or about 500 characters. */
export function paragraphs(segments: Segment[], text: string): { start: number; text: string }[] {
  if (!segments.length) return [{ start: 0, text }]
  const out: { start: number; pieces: string[] }[] = []
  let cur: { start: number; pieces: string[]; len: number } | null = null
  let lastEnd = 0
  for (const s of segments) {
    if (!cur || s.start - lastEnd >= 1.5 || cur.len >= 500) {
      if (cur) out.push(cur)
      cur = { start: s.start, pieces: [s.text], len: s.text.length }
    } else {
      cur.pieces.push(s.text)
      cur.len += s.text.length
    }
    lastEnd = s.end
  }
  if (cur) out.push(cur)
  return out.map((p) => ({ start: p.start, text: joinPieces(p.pieces) })).filter((p) => p.text)
}

export function summaryLabel(rec: Pick<TranscriptRecord, "kind" | "durationSec">): string {
  return `${KIND_LABEL[rec.kind].ru} · ${clock(rec.durationSec)}`
}

export function blockHtml(rec: TranscriptRecord, display: "collapsed" | "expanded"): string {
  const paras = paragraphs(rec.segments, rec.text)
    .map((p) => `    <p data-start="${p.start.toFixed(1)}"><span class="seomeow-transcript__time">${clock(p.start)}</span> ${esc(p.text)}</p>`)
    .join("\n")
  const note = rec.demo
    ? "Демо-режим: движок распознавания не подключён, это не текст записи."
    : "Сделана автоматически, возможны ошибки."
  return [
    `<details class="seomeow-transcript" data-extension="audio2text" data-kind="${rec.kind}" data-message="${rec.number}"${rec.demo ? ' data-demo="true"' : ""}${display === "expanded" ? " open" : ""}>`,
    `  <summary>${esc(summaryLabel(rec))}</summary>`,
    `  <div class="seomeow-transcript__text"${rec.language ? ` lang="${esc(rec.language)}"` : ""}>`,
    paras,
    "  </div>",
    `  <p class="seomeow-transcript__note">${note}</p>`,
    "</details>",
  ].join("\n")
}

const isoDuration = (sec: number) => {
  const s = Math.max(1, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${s % 60 || (!h && !m) ? `${s % 60}S` : ""}`
}

/** JSON-LD for one post's recordings, or null when there is nothing real to say (demo or hidden). */
export function jsonLd(recs: TranscriptRecord[]): Record<string, unknown> | null {
  const real = recs.filter((r) => !r.demo && !r.hidden)
  if (!real.length) return null
  const first = real[0]!
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    "@id": first.postUrl,
    url: first.postUrl,
    associatedMedia: real.map((r) => ({
      "@type": KIND_LABEL[r.kind].schema,
      name: r.title,
      contentUrl: r.mediaUrl,
      encodingFormat: r.contentType,
      duration: isoDuration(r.durationSec),
      uploadDate: r.createdAt,
      ...(r.thumbnailUrl ? { thumbnailUrl: r.thumbnailUrl } : {}),
      ...(r.language ? { inLanguage: r.language } : {}),
      transcript: r.text,
    })),
  }
}

/** `<script type="application/ld+json">` with `<` escaped so a transcript cannot close the tag. */
export function jsonLdScript(data: Record<string, unknown>): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`
}

/** The snippet for the blog's post page: the blocks plus JSON-LD. */
export function snippet(recs: TranscriptRecord[], display: "collapsed" | "expanded"): string {
  const shown = recs.filter((r) => !r.hidden)
  const ld = jsonLd(shown)
  return `${shown.map((r) => blockHtml(r, display)).join("\n")}${ld ? `\n${jsonLdScript(ld)}` : ""}\n`
}

/** The resource the public `/api/v1/posts/{slug}/resources` would add (proposal, not served today). */
export function resourceJson(recs: TranscriptRecord[]): { resources: Record<string, unknown>[] } {
  return {
    resources: recs
      .filter((r) => !r.hidden)
      .map((r) => ({
        type: "TgMediaResource",
        id: String(r.number),
        kind: r.kind,
        durationSec: Math.round(r.durationSec),
        mimeType: r.contentType,
        transcript: r.text,
        transcriptLanguage: r.language ?? null,
        engine: `${r.provider}:${r.model}`,
        demo: r.demo,
        transcribedAt: r.transcribedAt,
      })),
  }
}

const PAGE_CSS = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1f24;--muted:#5b6470;--line:#d9dee5;--card:#f6f8fa;--accent:#2a6df4}
@media (prefers-color-scheme:dark){:root{--bg:#0f1216;--fg:#e6e9ee;--muted:#9aa4b2;--line:#2a313b;--card:#161b22;--accent:#6ea0ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 64px}h1{font-size:24px;margin:0 0 4px}.lead{color:var(--muted);margin:0 0 24px}
article{border-top:1px solid var(--line);padding:20px 0}article h2{font-size:18px;margin:0 0 4px}article .meta{color:var(--muted);font-size:14px;margin:0 0 12px}
a{color:var(--accent)}.banner{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 14px;margin:0 0 20px;font-size:14px}
.seomeow-transcript{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 14px;margin:8px 0}
.seomeow-transcript summary{cursor:pointer;font-weight:600}.seomeow-transcript__time{color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums;margin-right:4px}
.seomeow-transcript__note{color:var(--muted);font-size:13px;margin:8px 0 0}.skip{color:var(--muted);font-size:14px}
`

/** A local preview of what the blog would show for each post (opens from disk, no scripts). */
export function previewPage(opts: {
  blog: string
  channelName: string
  posts: { slug: string; title: string; postUrl: string; createdAt: string; recs: TranscriptRecord[] }[]
  display: "collapsed" | "expanded"
  provider: string
}): string {
  const demo = opts.posts.some((p) => p.recs.some((r) => r.demo))
  const items = opts.posts
    .map((p) => {
      const shown = p.recs.filter((r) => !r.hidden)
      const body = shown.length ? snippet(shown, opts.display) : `<p class="skip">Расшифровка скрыта владельцем.</p>\n`
      return `<article>\n<h2><a href="${esc(p.postUrl)}">${esc(p.title)}</a></h2>\n<p class="meta">${esc(p.createdAt.slice(0, 10))} · ${esc(p.slug)}</p>\n${body}</article>`
    })
    .join("\n")
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>audio2text: ${esc(opts.channelName)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<main>
<h1>Расшифровки записей: ${esc(opts.channelName)}</h1>
<p class="lead">Так блок выглядел бы под постом в блоге <a href="${esc(opts.blog)}">${esc(new URL(opts.blog).host)}</a>. Движок: ${esc(opts.provider)}. Постов с расшифровкой: ${opts.posts.length}.</p>
${demo ? '<p class="banner">Демо-режим: движок распознавания не подключён, тексты ниже - заглушки, не расшифровки. Как подключить движок - README расширения.</p>\n' : ""}${items || '<p class="skip">Пока нет ни одной расшифровки.</p>'}
</main>
</body>
</html>
`
}
