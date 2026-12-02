/**
 * Parser of Telegram's public discussion widget page: `https://t.me/<channel>/<post>?embed=1&discussion=1`.
 * This is the page the official widget (telegram-widget.js, data-telegram-discussion) loads into
 * its iframe; it is server-rendered HTML with the latest comments of the post.
 *
 * The parser reads only what the extension may publish: message id, the id it replies to,
 * display name, text, date, edited mark and the link to the commenter's photo. Profile links and
 * peer ids on the page are read only to tell a reader from the channel and are then dropped.
 *
 * The markup is Telegram's, not a public API: if Telegram changes it, `parseDiscussionHtml`
 * returns fewer comments, never wrong data (every field is matched by its own class). The tests
 * pin the structure seen on 2026-12-01.
 */
import type { RawComment, Thread } from "./types.js"

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** Inner HTML of a message text -> plain text and its links. */
export function htmlToText(html: string): { text: string; links: string[] } {
  const links: string[] = []
  const text = html
    // Emoji are images with the character inside <b>: keep the character.
    .replace(/<i class="emoji"[^>]*>\s*<b>([\s\S]*?)<\/b>\s*<\/i>/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const url = decodeEntities(href)
      if (/^https?:\/\//i.test(url)) links.push(url)
      return inner
    })
  return { text: decodeEntities(stripTags(text)).replace(/[ \t]+\n/g, "\n").trim(), links }
}

/**
 * Removes every tag, repeating until nothing changes: one pass over `<scr<b>ipt>` would leave
 * `<script>`. The result is plain text; whoever renders it escapes it (textHtml in render.ts).
 */
export function stripTags(html: string): string {
  let out = html
  for (let prev = ""; prev !== out; ) {
    prev = out
    out = out.replace(/<[^<>]*>/g, "")
  }
  return out
}

function firstMatch(s: string, re: RegExp): string | undefined {
  return re.exec(s)?.[1]
}

/** One `tgme_widget_message_wrap` block -> a comment, or null when it has no text. */
function parseMessage(block: string, channelTitle: string | undefined): RawComment | "non_text" | null {
  const idRaw = firstMatch(block, /data-post-id="(\d+)"/)
  if (!idRaw) return null
  // The message author is the first author block of the bubble; a quoted reply has its own after it.
  const authorHtml = firstMatch(block, /<div class="tgme_widget_message_author[^"]*">([\s\S]*?)<\/div>/) ?? ""
  const nameHtml = firstMatch(authorHtml, /<span dir="auto" class="name[^"]*">([\s\S]*?)<\/span>/) ?? authorHtml
  const authorName = htmlToText(nameHtml).text
  const textHtml = firstMatch(block, /<div class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/)
  if (textHtml === undefined) return "non_text"
  const { text, links } = htmlToText(textHtml)
  if (!text) return "non_text"
  const replyRaw = firstMatch(block, /class="tgme_widget_message_reply[^"]*js-reply_to"[^>]*data-reply-to="(\d+)"/)
  const date = firstMatch(block, /<time datetime="([^"]+)"/) ?? ""
  const edited = /<\/time><\/a>(?:&nbsp;|\s)*edited/.test(block)
  const photo = decodeEntities(firstMatch(block, /class="tgme_widget_message_user_photo[^"]*"[^>]*>\s*<img src="([^"]+)"/) ?? "")
  // The author answers either as the channel (its exact title) or as the discussion group, whose
  // title usually contains the channel's ("Comments | <channel>"). A reader has a profile link
  // when they have a username; a chat speaking for itself has none.
  const hasProfileLink = /<a\s[^>]*href="https:\/\/t\.me\//.test(authorHtml)
  const title = channelTitle?.trim()
  const isChannel = !!title && (authorName === title || (!hasProfileLink && authorName.includes(title)))
  return {
    id: Number(idRaw),
    replyTo: replyRaw ? Number(replyRaw) : null,
    authorName,
    authorKind: isChannel ? "channel" : "reader",
    text,
    links,
    date: date ? new Date(date).toISOString() : "",
    edited,
    ...(/^https:\/\//.test(photo) ? { photoUrl: photo } : {}),
  }
}

export interface ParseOptions {
  channel: string
  postId: number
  /** The channel's display name (public API `/channel` name): replies under it are the author's. */
  channelTitle?: string
}

export function parseDiscussionHtml(html: string, options: ParseOptions): Thread {
  const base = { channel: options.channel, postId: options.postId, skippedNonText: 0, ...(options.channelTitle ? { channelTitle: options.channelTitle } : {}) }
  if (!html.includes("body_widget_discussion")) {
    throw new Error("not a Telegram discussion widget page")
  }
  // No linked group: Telegram shows a notice and no form to comment.
  if (/Discussion is not available/.test(html) || !html.includes("js-new_message_form")) {
    return { ...base, status: "no_discussion", total: 0, comments: [] }
  }
  const header = firstMatch(html, /js-header">([^<]*)</) ?? ""
  const totalRaw = firstMatch(header, /(\d[\d\s,.]*)\s+comments?/i)
  const total = totalRaw ? Number(totalRaw.replace(/[\s,.]/g, "")) : null
  const comments: RawComment[] = []
  let skippedNonText = 0
  for (const block of html.split('<div class="tgme_widget_message_wrap').slice(1)) {
    const parsed = parseMessage(block, options.channelTitle)
    if (parsed === "non_text") skippedNonText++
    else if (parsed) comments.push(parsed)
  }
  comments.sort((a, b) => a.id - b.id)
  const status = comments.length === 0 && skippedNonText === 0 ? "empty" : "ok"
  return { ...base, status, total: total ?? comments.length + skippedNonText, skippedNonText, comments }
}
