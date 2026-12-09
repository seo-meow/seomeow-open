/**
 * The saved data behind the insights example (demo/insights/): one real channel, read on one day.
 *
 *   npm run site:insights-snapshot     reads the network, writes site/insights-demo/snapshot.json
 *
 * Three public sources, no key, no dashboard data:
 *   1. https://t.me/s/<channel>: Telegram's public preview. Per post: date, views as Telegram shows
 *      them on that day (views pile up, so an old post had more time), length of the text, format.
 *   2. https://<blog>.seomeow.com/api/v1/posts: the blog's public API, for the post titles on the blog.
 *   3. Public search suggestions of Yandex (suggest.yandex.ru) and Google (suggestqueries.google.com)
 *      for the topics of the strongest posts (SEEDS below: picked by hand from the post texts).
 *
 * The marketplace build renders the page from this file (report.ts), so it needs no network and
 * shows the date of the copy. Everything outside ASCII and Cyrillic is written as a \u escape, so the
 * repository's emoji check passes while the post texts keep their characters.
 */
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

export const SNAPSHOT_FILE = join(import.meta.dirname, "snapshot.json")

export interface TgPost {
  id: number
  url: string
  /** ISO 8601, as Telegram gives it. */
  date: string
  /** Views on the day of the copy; null when Telegram shows none. */
  views: number | null
  /** Visible characters of the post text (0 for a video or photo without text). */
  chars: number
  /** What the post is: text, text with photo, text with video, video, round video, photo, other. */
  format: "text" | "photo+text" | "video+text" | "video" | "round" | "photo" | "other"
  /** The first line of the text, up to 120 characters. */
  first_line: string
}

export interface BlogPost {
  slug: string
  title: string
  /** The Telegram post number the blog post came from (the slug starts with it). */
  tg_id: number | null
}

export interface SuggestSet {
  /** The topic as typed into the search box. */
  seed: string
  /** The post whose topic it is. */
  post_id: number
  /** The topic in the post's own words, when its first line does not name it. */
  topic?: string
  source: "yandex" | "google"
  url: string
  suggestions: string[]
}

export interface Snapshot {
  read_at: string
  channel: { username: string; name: string; subscribers: number | null; telegram: string; blog: string }
  telegram: { source: string; posts: TgPost[] }
  blog: { source: string; total: number; posts: BlogPost[] }
  suggest: { note: string; sets: SuggestSet[] }
}

export const CHANNEL = "Alexandr_Palchikov"
export const BLOG = "https://alexandr-palchikov.seomeow.com"

/**
 * Topics typed into the search boxes, one per strong post with a text (the three most viewed in the
 * last 12 months, read on 08.12.2026): 183 is chapter 10 of notes for emigrants, 182 launches a project
 * that brings Russian-speaking brands into AI answers, 181 continues 180 on demography. The words are
 * the post's own topic, shortened to what a reader types; a seed without suggestions is not used.
 */
export const SEEDS: { post_id: number; seed: string; topic?: string }[] = [
  { post_id: 183, seed: "эмиграция из россии" },
  { post_id: 182, seed: "продвижение в нейросетях" },
  { post_id: 181, seed: "проблема демографии", topic: "Я разобрался и нащупал проблему демографии (продолжение)" },
]

const UA = "Mozilla/5.0 (compatible; seomeow-open insights demo snapshot)"

async function get(url: string, f: typeof fetch): Promise<string> {
  let last: unknown
  for (let i = 0; i < 4; i++) {
    try {
      const res = await f(url, { headers: { "user-agent": UA, "accept-language": "ru" }, signal: AbortSignal.timeout(20_000) })
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
      return await res.text()
    } catch (e) {
      last = e
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
  throw last instanceof Error ? last : new Error(String(last))
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", hellip: "…" }
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** "916" -> 916, "1.2K" -> 1200 (Telegram rounds from a thousand). */
export function parseViews(s: string | undefined): number | null {
  if (!s) return null
  const m = /^([\d.,]+)\s*([KM]?)$/i.exec(s.trim())
  if (!m) return null
  const n = parseFloat(m[1]!.replace(",", "."))
  return Math.round(n * (m[2]?.toUpperCase() === "K" ? 1000 : m[2]?.toUpperCase() === "M" ? 1_000_000 : 1))
}

/** One page of t.me/s markup to posts. Exported for the tests. */
export function parseFeedPage(html: string, username: string): TgPost[] {
  const out: TgPost[] = []
  for (const block of html.split('class="tgme_widget_message_wrap').slice(1)) {
    const id = /data-post="[^"/]+\/(\d+)"/.exec(block)?.[1]
    const date = /<time[^>]*datetime="([^"]+)"/.exec(block)?.[1]
    if (!id || !date) continue
    const views = parseViews(/tgme_widget_message_views">([^<]*)</.exec(block)?.[1])
    // The message text is the div right inside the bubble (a reply quote has its own, smaller one).
    const textHtml = /<div class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/.exec(block)?.[1] ?? ""
    const text = decode(textHtml.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
      .replace(/[ \t ]+/g, " ")
      .trim()
    const chars = [...text.replace(/\s+/g, " ")].length
    const photo = /tgme_widget_message_photo_wrap|tgme_widget_message_grouped/.test(block)
    const video = /tgme_widget_message_video_player/.test(block)
    const round = /tgme_widget_message_roundvideo/.test(block)
    const format: TgPost["format"] = round ? "round" : video ? (chars > 0 ? "video+text" : "video") : photo ? (chars > 0 ? "photo+text" : "photo") : chars > 0 ? "text" : "other"
    const first = (text.split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "").slice(0, 120)
    out.push({ id: Number(id), url: `https://t.me/${username}/${id}`, date, views, chars, format, first_line: first })
  }
  return out
}

async function readTelegram(username: string, f: typeof fetch, limit = 100): Promise<{ posts: TgPost[]; subscribers: number | null; name: string }> {
  const posts = new Map<number, TgPost>()
  let before: number | undefined
  let subscribers: number | null = null
  let name = username
  for (let page = 0; page < 10 && posts.size < limit; page++) {
    const html = await get(`https://t.me/s/${username}${before ? `?before=${before}` : ""}`, f)
    if (page === 0) {
      const subs = /counter_value">([^<]+)<\/span>\s*<span class="counter_type">subscribers/.exec(html)?.[1]
      subscribers = parseViews(subs?.replace(/\s/g, ""))
      name = decode(/<div class="tgme_channel_info_header_title"><span[^>]*>([^<]+)/.exec(html)?.[1] ?? username)
    }
    const found = parseFeedPage(html, username)
    if (found.length === 0) break
    for (const p of found) posts.set(p.id, p)
    const min = Math.min(...found.map((p) => p.id))
    if (before !== undefined && min >= before) break
    before = min
  }
  return { posts: [...posts.values()].sort((a, b) => a.id - b.id), subscribers, name }
}

async function readBlog(base: string, f: typeof fetch): Promise<{ total: number; posts: BlogPost[] }> {
  const posts: BlogPost[] = []
  let total = 0
  for (let page = 0; page < 20; page++) {
    const body = JSON.parse(await get(`${base}/api/v1/posts?page=${page}`, f)) as { posts: { slug: string; title: string }[]; nextPage: number | null; totalPosts: number }
    total = body.totalPosts
    for (const p of body.posts) {
      const n = /^(\d+)-/.exec(p.slug)?.[1]
      posts.push({ slug: p.slug, title: p.title.replace(/\s+/g, " ").trim(), tg_id: n ? Number(n) : null })
    }
    if (body.nextPage === null || body.nextPage === undefined || body.posts.length === 0) break
  }
  return { total, posts }
}

async function readSuggest(seed: string, post_id: number, topic: string | undefined, f: typeof fetch): Promise<SuggestSet[]> {
  const q = encodeURIComponent(seed)
  const yandex = `https://suggest.yandex.ru/suggest-ff.cgi?part=${q}&uil=ru`
  const google = `https://suggestqueries.google.com/complete/search?client=firefox&hl=ru&gl=ru&q=${q}`
  const out: SuggestSet[] = []
  for (const [source, url] of [["yandex", yandex], ["google", google]] as const) {
    const body = JSON.parse(await get(url, f)) as [string, string[]]
    const suggestions = (body[1] ?? []).map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== seed.toLowerCase())
    out.push({ seed, post_id, ...(topic ? { topic } : {}), source, url, suggestions })
  }
  return out
}

/** JSON with everything outside ASCII and Cyrillic as \u escapes (the repo's emoji check stays green). */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value, null, 1).replace(/[^\u0000-~Ѐ-ӿ«»…№]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
}

export async function takeSnapshot(f: typeof fetch = fetch, now = new Date()): Promise<Snapshot> {
  const tg = await readTelegram(CHANNEL, f)
  const blog = await readBlog(BLOG, f)
  const sets: SuggestSet[] = []
  for (const s of SEEDS) sets.push(...(await readSuggest(s.seed, s.post_id, s.topic, f)))
  return {
    read_at: now.toISOString(),
    channel: { username: CHANNEL, name: tg.name, subscribers: tg.subscribers, telegram: `https://t.me/${CHANNEL}`, blog: BLOG },
    telegram: { source: `https://t.me/s/${CHANNEL}`, posts: tg.posts },
    blog: { source: `${BLOG}/api/v1/posts`, total: blog.total, posts: blog.posts },
    suggest: { note: "Публичные подсказки поисковой строки, без входа в аккаунт, язык ru, регион по умолчанию", sets },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const snap = await takeSnapshot()
  writeFileSync(SNAPSHOT_FILE, `${asciiJson(snap)}\n`)
  console.log(`snapshot: ${snap.telegram.posts.length} Telegram posts, ${snap.blog.posts.length} blog posts, ${snap.suggest.sets.length} suggestion sets -> ${SNAPSHOT_FILE}`)
}
