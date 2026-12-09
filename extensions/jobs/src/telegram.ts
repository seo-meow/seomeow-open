/**
 * The second source of posts: Telegram's public preview of a channel, https://t.me/s/<channel>.
 * Used when the channel has no SeoMeow blog yet (the blog API answers 404 channel-not-found), so a
 * channel owner can see their vacancy site before connecting. Real data, no key, public channels
 * only. It is Telegram's page markup, not an API, so it can change: the blog API stays the main
 * source. Only the host t.me is requested, the channel name is checked first, 20 posts a page,
 * older pages through ?before=<id>.
 *
 * Every message becomes the same shape the blog API gives (PostDetails with a content tree), so the
 * rest of the service does not know where a post came from. Telegram's feed has no SeoMeow
 * moderation marks: ads are recognised by the legal marking in the text (erid, "Реклама", #реклама)
 * and get the ADS mark; forwarded messages are kept and marked in `forwardedFrom`.
 */
import type { ContentNode, PostDetails } from "@seomeow/sdk"

export const CHANNEL_RE = /^[A-Za-z0-9_]{4,64}$/

export interface FeedChannel {
  username: string
  name: string
  description: string
  /** Absolute URL of the channel photo on Telegram's CDN, if the page has one. */
  photo?: string
  subscribers?: number
  url: string
}

export interface FeedPost extends PostDetails {
  forwardedFrom?: string
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…" }
export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** The inner HTML of the first element whose opening tag matches `open`, balanced on `<div`. */
function innerDiv(html: string, open: RegExp): string | null {
  const m = open.exec(html)
  if (!m) return null
  let i = m.index + m[0].length
  const start = i
  let depth = 1
  const re = /<(\/?)div\b[^>]*>/gi
  re.lastIndex = i
  for (let t = re.exec(html); t; t = re.exec(html)) {
    depth += t[1] ? -1 : 1
    if (depth === 0) return html.slice(start, t.index)
    i = re.lastIndex
  }
  return html.slice(start)
}

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/i

/**
 * Message HTML to a content tree: <b>/<strong> -> Bold, <a> -> TextLink (a link whose text is an
 * e-mail -> Email, @name -> Mention), <br> -> a line break, emoji images -> their character. Other
 * tags keep their text.
 */
export function htmlToContent(html: string): ContentNode {
  const root: ContentNode = { type: "Block", content: [] }
  const stack: { node: ContentNode; tag: string }[] = [{ node: root, tag: "#root" }]
  const top = () => stack[stack.length - 1]!.node
  const push = (n: ContentNode) => (top().content ??= []).push(n)
  const re = /<(\/?)([a-z0-9-]+)([^>]*)>|([^<]+)/gi
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[4] !== undefined) {
      push({ type: "Text", text: decode(m[4]) })
      continue
    }
    const closing = m[1] === "/"
    const tag = m[2]!.toLowerCase()
    const attrs = m[3] ?? ""
    if (tag === "br") {
      push({ type: "Text", text: "\n" })
      continue
    }
    if (closing) {
      const i = stack.map((s) => s.tag).lastIndexOf(tag)
      if (i > 0) {
        const done = stack.splice(i)
        for (const d of done) finish(d.node)
      }
      continue
    }
    if (/\/\s*$/.test(attrs)) continue
    let node: ContentNode
    if (tag === "b" || tag === "strong") node = { type: "Bold", content: [] }
    else if (tag === "a") node = { type: "TextLink", url: decode(/href="([^"]*)"/i.exec(attrs)?.[1] ?? ""), content: [] }
    else if (tag === "blockquote" || tag === "pre") node = { type: tag === "pre" ? "Pre" : "Blockquote", content: [] }
    else node = { type: "Span", content: [] }
    push(node)
    stack.push({ node, tag })
  }
  return root
}

/** A link whose visible text is an e-mail or a @name is that, whatever the href says. */
function finish(n: ContentNode): void {
  if (n.type !== "TextLink") return
  const text = textOf(n).replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").trim()
  if (EMAIL.test(text)) {
    n.type = "Email"
    n.content = [{ type: "Text", text }]
    delete n.url
  } else if (/^@[A-Za-z0-9_]{4,64}$/.test(text)) {
    n.type = "Mention"
    n.content = [{ type: "Text", text }]
    delete n.url
  }
}

function textOf(n: ContentNode): string {
  return typeof n.text === "string" ? n.text : (n.content ?? []).map(textOf).join("")
}

export function parseCount(raw: string): number | undefined {
  const m = /^([\d.,\s]+)\s*([KkMm])?$/.exec(raw.trim())
  if (!m) return undefined
  const n = Number(m[1]!.replace(/\s/g, "").replace(",", "."))
  if (!Number.isFinite(n)) return undefined
  return Math.round(n * (m[2] ? (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1))
}

const AD_MARK = /\berid\b|#реклама|(^|\n)\s*реклама[.:\s]|на правах рекламы/i

export function parseFeedChannel(html: string, username: string): FeedChannel {
  const meta = (p: string) => decode(new RegExp(`<meta property="${p}" content="([^"]*)"`, "i").exec(html)?.[1] ?? "")
  const title = /class="tgme_channel_info_header_title"[^>]*>(?:<span[^>]*>)?([^<]+)/i.exec(html)?.[1]
  const descHtml = innerDiv(html, /<div class="tgme_channel_info_description"[^>]*>/i)
  const description = descHtml ? decode(descHtml.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim() : meta("og:description")
  const photo = /<i class="tgme_page_photo_image[^"]*"[^>]*>\s*<img src="([^"]+)"/i.exec(html)?.[1] ?? meta("og:image")
  const subs = /<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">subscribers?<\/span>/i.exec(html)?.[1]
  return {
    username,
    name: decode(title ?? meta("og:title")).trim() || username,
    description,
    photo: photo ? (photo.startsWith("//") ? `https:${photo}` : photo) : undefined,
    subscribers: subs ? parseCount(subs) : undefined,
    url: `https://t.me/${username}`,
  }
}

/** The posts on one t.me/s page, oldest first, without service messages and empty ones. */
export function parseFeedPage(html: string, username: string): FeedPost[] {
  const out: FeedPost[] = []
  const postRe = new RegExp(`data-post="${username}/(\\d+)"`, "i")
  for (const part of html.split(/(?=<div class="tgme_widget_message_wrap)/).slice(1)) {
    const id = postRe.exec(part)?.[1]
    if (!id || /service_message/.test(part)) continue
    const textHtml = innerDiv(part, /<div class="tgme_widget_message_text[^"]*"[^>]*>/i)
    if (!textHtml) continue
    const content = htmlToContent(textHtml)
    const plain = textOf(content)
    if (!plain.trim()) continue
    const created = /<time[^>]*datetime="([^"]+)"/i.exec(part)?.[1]
    const createdAt = created ? new Date(created).toISOString() : new Date(0).toISOString()
    const fwd = /class="tgme_widget_message_forwarded_from_name"[^>]*>(?:<span[^>]*>)?([^<]+)/i.exec(part)?.[1]
    out.push(feedPost(username, id, createdAt, content, plain, fwd ? decode(fwd).trim() : undefined))
  }
  return out
}

/** One post of the feed from its parsed content. */
export function feedPost(username: string, id: string, createdAt: string, content: ContentNode, plain = textOf(content), forwardedFrom?: string): FeedPost {
  const firstLine = plain.split("\n").map((l) => l.trim()).find(Boolean) ?? ""
  return {
    id,
    channelId: username,
    slug: id,
    createdAt,
    title: firstLine.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").trim().slice(0, 140),
    content,
    isShort: plain.length < 280,
    isFeatured: false,
    readTime: Math.max(1, Math.round(plain.length / 1000)),
    moderation: AD_MARK.test(plain) ? [{ type: "ADS", metadata: { source: "telegram feed: legal ad marking in the text" } } as PostDetails["moderation"][number]] : [],
    tags: [],
    ...(forwardedFrom ? { forwardedFrom } : {}),
  }
}

const PLAIN_LINK = /https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?»)]|(?<![\w.@•])@[A-Za-z0-9_][A-Za-z0-9_•]{3,63}(?![A-Za-z0-9_•])/g

/**
 * Content from a post's plain text (an archive saved as text: no HTML, so a link hidden behind words is
 * lost). Addresses and @names become link nodes, so contacts are still found; e-mails are found by the
 * extractor in the text itself.
 */
export function textToContent(text: string): ContentNode {
  const root: ContentNode = { type: "Block", content: [] }
  const out = root.content as ContentNode[]
  text.split("\n").forEach((line, i) => {
    if (i > 0) out.push({ type: "Text", text: "\n" })
    let last = 0
    for (const m of line.matchAll(PLAIN_LINK)) {
      if (m.index > last) out.push({ type: "Text", text: line.slice(last, m.index) })
      out.push(m[0].startsWith("@") ? { type: "Mention", content: [{ type: "Text", text: m[0] }] } : { type: "Url", content: [{ type: "Text", text: m[0] }] })
      last = m.index + m[0].length
    }
    if (last < line.length) out.push({ type: "Text", text: line.slice(last) })
  })
  return root
}

export interface FeedResult {
  channel: FeedChannel
  posts: FeedPost[]
  pages: number
  complete: boolean
}

export class FeedError extends Error {}

export interface FeedOptions {
  fetch?: typeof fetch
  /** How many latest posts to read (default 100); "all" (or 0) reads the whole archive, page by page down to post 1. */
  limit?: number | "all"
  /** Pause between t.me/s pages, ms (default 0 for a short read, 1200 for the whole archive): t.me rate-limits fast readers. */
  pauseMs?: number
  /** Called after every page: posts read so far, pages, the oldest post id reached. */
  onProgress?: (p: { posts: number; pages: number; before: number | null }) => void
  /** Start below this post id (resume a long read that stopped). */
  startBefore?: number
  /** Sleep, replaceable in tests. */
  sleep?: (ms: number) => Promise<void>
}

/** Pages a short read may take; the whole archive has no cap but a safety net. */
const SHORT_READ_PAGES = 60
const ARCHIVE_PAGES = 5000

/** Reads up to `limit` latest posts of a public channel from t.me/s/<channel>, or the whole archive. */
export async function readFeed(username: string, opts: FeedOptions = {}): Promise<FeedResult> {
  if (!CHANNEL_RE.test(username)) throw new FeedError(`not a public Telegram channel username: ${username}`)
  const doFetch = opts.fetch ?? fetch
  const all = opts.limit === "all" || opts.limit === 0
  const limit = all ? Number.POSITIVE_INFINITY : ((opts.limit as number | undefined) ?? 100)
  const maxPages = all ? ARCHIVE_PAGES : SHORT_READ_PAGES
  const pause = opts.pauseMs ?? (all ? 1200 : 0)
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const byId = new Map<string, FeedPost>()
  let channel: FeedChannel | undefined
  let before: number | null = opts.startBefore ?? null
  let pages = 0
  let complete = false
  while (byId.size < limit && pages < maxPages) {
    if (pages > 0 && pause > 0) await sleep(pause)
    const url = `https://t.me/s/${username}${before ? `?before=${before}` : ""}`
    let html = ""
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await doFetch(url, { headers: { "user-agent": "seomeow-jobs/0.1 (+https://github.com/seo-meow/seomeow-open)" }, signal: AbortSignal.timeout(20_000), redirect: "manual" })
        if (res.status === 302 || res.status === 301) throw new FeedError(`t.me/s/${username}: no public preview (the channel is private, a user or a bot)`)
        // Too many requests: back off and try the same page again (a long read meets this now and then).
        if ((res.status === 429 || res.status >= 500) && attempt < (all ? 8 : 5)) {
          await sleep(Math.min(60_000, Math.max(pause, 1000) * 2 ** (attempt + 1)))
          continue
        }
        if (!res.ok) throw new FeedError(`t.me answered HTTP ${res.status} for ${url}`)
        html = await res.text()
        break
      } catch (e) {
        // A long read waits out a dropped connection (up to about 5 minutes) before it gives up.
        if (e instanceof FeedError || attempt >= (all ? 8 : 1)) throw e instanceof FeedError ? e : new FeedError(`${url}: ${(e as Error).message}`)
        if (all) await sleep(Math.min(60_000, Math.max(pause, 1000) * 2 ** (attempt + 1)))
      }
    }
    pages++
    if (!channel) {
      if (!/tgme_channel_info/.test(html)) throw new FeedError(`t.me/s/${username}: no public preview (the channel is private, a user or a bot)`)
      channel = parseFeedChannel(html, username)
    }
    const items = parseFeedPage(html, username)
    const ids = [...html.matchAll(new RegExp(`data-post="${username}/(\\d+)"`, "gi"))].map((m) => Number(m[1]))
    for (const p of items) byId.set(p.slug, p)
    if (!ids.length) {
      complete = true
      break
    }
    const min = Math.min(...ids)
    opts.onProgress?.({ posts: byId.size, pages, before: min })
    if (min <= 1 || (before !== null && min >= before)) {
      complete = true
      break
    }
    before = min
  }
  const posts = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || Number(b.slug) - Number(a.slug)).slice(0, all ? undefined : limit)
  return { channel: channel!, posts, pages, complete }
}
