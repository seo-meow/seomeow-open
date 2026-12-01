/**
 * HTML and JSON-LD output. Everything here is a pure function of a ThreadView, so the same
 * markup can be produced by this service, by a static build or by the blog's renderer.
 *
 * - `renderCommentsHtml`: the server-rendered list (readers and crawlers see it without scripts).
 * - `renderTelegramWidget`: the official Telegram discussion widget snippet (an iframe Telegram
 *   draws; it shows names and avatars as Telegram does, the name settings do not apply to it).
 * - `renderDiscussCta`: the «Обсудить в Telegram» link.
 * - `buildBlogPostingJsonLd`: schema.org `Comment` items inside the post's `BlogPosting`.
 *   Not `DiscussionForumPosting`: Google lists "an article or blog written by the site owner
 *   (even with comments)" as an invalid use of it.
 */
import type { CommentsSettings, ShownComment, ThreadView } from "./types.js"

export type Lang = "ru" | "en"

const T = {
  ru: {
    title: "Обсуждение в Telegram",
    author: "Автор",
    edited: "изменено",
    more: (n: number) => `Ещё ${n} в Telegram`,
    none: "Пока нет комментариев. Начните обсуждение в Telegram.",
    discuss: "Обсудить в Telegram",
    reply: "ответ",
  },
  en: {
    title: "Discussion on Telegram",
    author: "Author",
    edited: "edited",
    more: (n: number) => `${n} more on Telegram`,
    none: "No comments yet. Start the discussion on Telegram.",
    discuss: "Discuss on Telegram",
    reply: "reply",
  },
} as const

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

/** Text -> HTML: escaped, line breaks kept, http(s) URLs as `ugc nofollow` links. */
function textHtml(text: string): string {
  const parts = text.split(/(\bhttps?:\/\/[^\s<>"]+)/gi)
  return parts
    .map((part, i) =>
      i % 2 === 1
        ? `<a href="${escapeHtml(part)}" rel="ugc nofollow noopener" target="_blank">${escapeHtml(part)}</a>`
        : escapeHtml(part),
    )
    .join("")
    .replace(/\n/g, "<br>")
}

function formatDate(iso: string, lang: Lang): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString(lang === "ru" ? "ru-RU" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
}

function commentHtml(c: ShownComment, lang: Lang): string {
  const t = T[lang]
  const cls = ["smc-comment", c.parentId !== null ? "smc-reply" : "", c.isAuthor ? "smc-by-author" : ""].filter(Boolean).join(" ")
  return [
    `<li class="${cls}" id="comment-${c.id}">`,
    `<div class="smc-meta"><span class="smc-name">${escapeHtml(c.name)}</span>`,
    c.isAuthor ? ` <span class="smc-badge">${t.author}</span>` : "",
    ` <a class="smc-date" href="${escapeHtml(c.url)}" rel="nofollow noopener" target="_blank"><time datetime="${escapeHtml(c.date)}">${escapeHtml(formatDate(c.date, lang))}</time></a>`,
    c.edited ? ` <span class="smc-edited">${t.edited}</span>` : "",
    `</div>`,
    `<div class="smc-text">${textHtml(c.text)}</div>`,
    `</li>`,
  ].join("")
}

/** The server-rendered discussion. Empty string when the channel has no discussion group. */
export function renderCommentsHtml(view: ThreadView, lang: Lang = "ru"): string {
  if (view.status === "no_discussion") return ""
  const t = T[lang]
  const items = view.comments.map((c) => commentHtml(c, lang)).join("\n")
  return [
    `<section class="smc-discussion" data-seomeow-ext="comments" data-post="${escapeHtml(view.channel)}/${view.postId}">`,
    `<h2 class="smc-title">${t.title}</h2>`,
    // "No comments yet" only when there really are none; all of them hidden -> just "N more on Telegram".
    view.comments.length > 0 ? `<ol class="smc-list">\n${items}\n</ol>` : view.more > 0 ? "" : `<p class="smc-empty">${t.none}</p>`,
    view.more > 0
      ? `<p class="smc-more"><a href="${escapeHtml(view.discussionUrl)}" rel="nofollow noopener" target="_blank">${t.more(view.more)}</a></p>`
      : "",
    renderDiscussCta(view.channel, view.postId, lang),
    `</section>`,
  ]
    .filter(Boolean)
    .join("\n")
}

export function renderDiscussCta(channel: string, postId: number, lang: Lang = "ru"): string {
  const href = `https://t.me/${encodeURIComponent(channel)}/${postId}`
  return `<p class="smc-cta"><a class="smc-cta-link" href="${escapeHtml(href)}" rel="nofollow noopener" target="_blank">${T[lang].discuss}</a></p>`
}

const CHANNEL_RE = /^[A-Za-z0-9_]{4,64}$/

/**
 * The official Telegram discussion widget, exactly as https://core.telegram.org/widgets/discussion
 * documents it. Telegram draws it in an iframe from t.me; nothing of it is in the page HTML.
 */
export function renderTelegramWidget(
  channel: string,
  postId: number,
  options: { limit?: number; dark?: boolean; colorful?: boolean } = {},
): string {
  if (!CHANNEL_RE.test(channel) || !Number.isInteger(postId) || postId <= 0) {
    throw new Error("renderTelegramWidget: channel must be a public username and postId a positive integer")
  }
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 100)
  const attrs = [
    `data-telegram-discussion="${channel}/${postId}"`,
    `data-comments-limit="${limit}"`,
    options.colorful ? `data-colorful="1"` : "",
    options.dark ? `data-dark="1"` : "",
  ].filter(Boolean)
  return `<script async src="https://telegram.org/js/telegram-widget.js?22" ${attrs.join(" ")}></script>`
}

/** What goes under a post for these settings: the widget, or the server-rendered list. */
export function renderForSettings(view: ThreadView, settings: CommentsSettings, lang: Lang = "ru"): string {
  if (view.status === "no_discussion") return renderDiscussCta(view.channel, view.postId, lang)
  if (settings.view === "telegram_widget") {
    return [renderTelegramWidget(view.channel, view.postId, { limit: Math.min(settings.max_per_post, 100) }), renderDiscussCta(view.channel, view.postId, lang)].join("\n")
  }
  return renderCommentsHtml(view, lang)
}

export interface PostMeta {
  /** Canonical URL of the post page on the blog. */
  url: string
  headline: string
  datePublished?: string
  dateModified?: string
  /** The channel's display name, for the author of the post and of the channel's replies. */
  channelName: string
}

type JsonLdComment = {
  "@type": "Comment"
  text: string
  dateCreated: string
  url: string
  author: { "@type": "Person" | "Organization"; name: string }
  comment?: JsonLdComment[]
}

/**
 * `BlogPosting` of the post with the shown comments. Replies are nested under the comment they
 * answer (`Comment.comment`). `commentCount` is the number of comments on the page, so the markup
 * never claims more than a reader can see.
 */
export function buildBlogPostingJsonLd(post: PostMeta, view: ThreadView): Record<string, unknown> {
  const byId = new Map<number, JsonLdComment>()
  const roots: JsonLdComment[] = []
  for (const c of view.comments) {
    const item: JsonLdComment = {
      "@type": "Comment",
      text: c.text,
      dateCreated: c.date,
      url: c.url,
      author: c.isAuthor ? { "@type": "Organization", name: post.channelName } : { "@type": "Person", name: c.name },
    }
    byId.set(c.id, item)
    const parent = c.parentId !== null ? byId.get(c.parentId) : undefined
    if (parent) (parent.comment ??= []).push(item)
    else roots.push(item)
  }
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    "@id": post.url,
    url: post.url,
    headline: post.headline,
    ...(post.datePublished ? { datePublished: post.datePublished } : {}),
    ...(post.dateModified ? { dateModified: post.dateModified } : {}),
    author: { "@type": "Organization", name: post.channelName },
    discussionUrl: view.discussionUrl,
    commentCount: view.comments.length,
    ...(roots.length > 0 ? { comment: roots } : {}),
  }
}

/** JSON-LD as a script tag; `<` is escaped so comment text cannot close the tag. */
export function jsonLdScript(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`
}

/** Minimal styles for the list, scoped by the smc- prefix; a site may replace them. */
export const COMMENTS_CSS = `
.smc-discussion{margin:2rem 0;font:inherit}
.smc-title{font-size:1.15rem;margin:0 0 .75rem}
.smc-list{list-style:none;margin:0;padding:0}
.smc-comment{padding:.6rem 0;border-top:1px solid rgba(127,127,127,.25)}
.smc-reply{margin-left:1.5rem}
.smc-meta{font-size:.9rem;opacity:.85}
.smc-name{font-weight:600}
.smc-badge{font-size:.75rem;padding:0 .35rem;border:1px solid currentColor;border-radius:.4rem}
.smc-date{color:inherit;opacity:.7}
.smc-text{margin-top:.25rem;white-space:normal;overflow-wrap:anywhere}
.smc-more a,.smc-cta-link{color:#155dfc}
.smc-cta{margin-top:1rem}
`.trim()
