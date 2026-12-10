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
    reply: "Ответить",
    replyTo: (name: string) => `Ответить: ${name}`,
    pinned: "Ответ автора",
    count: (n: number) => `${n} ${plural(n, ["комментарий", "комментария", "комментариев"])}`,
  },
  en: {
    title: "Discussion on Telegram",
    author: "Author",
    edited: "edited",
    more: (n: number) => `${n} more on Telegram`,
    none: "No comments yet. Start the discussion on Telegram.",
    discuss: "Discuss on Telegram",
    reply: "Reply",
    replyTo: (name: string) => `Reply to ${name}`,
    pinned: "Author's answer",
    count: (n: number) => `${n} ${n === 1 ? "comment" : "comments"}`,
  },
} as const

function plural(n: number, forms: readonly [string, string, string]): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return forms[0]
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1]
  return forms[2]
}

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

/** The photo over the monogram: a photo that fails to load leaves the monogram (alt=""). */
function avatarImg(src: string | undefined): string {
  if (!src || !/^(?:https?:\/\/[^\s"'<>]+|\.?\/[^\s"'<>]*|avatars\/[^\s"'<>]+)$/.test(src)) return ""
  return `<img class="smc-photo" src="${escapeHtml(src)}" alt="" width="36" height="36" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
}

function commentHtml(c: ShownComment, lang: Lang): string {
  const t = T[lang]
  const cls = ["smc-comment", c.parentId !== null ? "smc-reply" : "", c.isAuthor ? "smc-by-author" : ""].filter(Boolean).join(" ")
  const initial = c.name.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? "?"
  return [
    `<li class="${cls}" id="comment-${c.id}">`,
    `<div class="smc-head"><span class="smc-avatar" aria-hidden="true">${escapeHtml(initial)}${avatarImg(c.avatar)}</span>`,
    `<div class="smc-who"><div class="smc-meta"><span class="smc-name">${escapeHtml(c.name)}</span>`,
    c.isAuthor ? ` <span class="smc-badge">${t.author}</span>` : "",
    `</div>`,
    `<div class="smc-sub"><a class="smc-date" href="${escapeHtml(c.url)}" rel="nofollow noopener" target="_blank"><time datetime="${escapeHtml(c.date)}">${escapeHtml(formatDate(c.date, lang))}</time></a>`,
    c.edited ? ` <span class="smc-edited">${t.edited}</span>` : "",
    `</div></div></div>`,
    `<div class="smc-text">${textHtml(c.text)}</div>`,
    `<div class="smc-actions"><a class="smc-reply-link" href="${escapeHtml(c.url)}" rel="nofollow noopener" target="_blank" aria-label="${escapeHtml(t.replyTo(c.name))}">${t.reply}</a></div>`,
    `</li>`,
  ].join("")
}

export interface CommentThread {
  /** The author answered somewhere in this thread: it goes first, marked «Ответ автора». */
  pinned: boolean
  /** The top-level comment first, then its replies (at any depth) in their order. */
  comments: ShownComment[]
}

/** Shown comments -> threads, the ones with an author's answer first; otherwise the original order. */
export function groupThreads(comments: readonly ShownComment[]): CommentThread[] {
  const byId = new Map(comments.map((c) => [c.id, c] as const))
  const rootOf = (c: ShownComment): number => {
    let cur = c
    for (let i = 0; cur.parentId !== null && i < comments.length; i++) {
      const parent = byId.get(cur.parentId)
      if (!parent) break
      cur = parent
    }
    return cur.id
  }
  const threads = new Map<number, ShownComment[]>()
  for (const c of comments) {
    const root = rootOf(c)
    const list = threads.get(root)
    if (list) list.push(c)
    else threads.set(root, [c])
  }
  const all = [...threads.values()].map((list) => ({ pinned: list.slice(1).some((c) => c.isAuthor), comments: list }))
  return [...all.filter((th) => th.pinned), ...all.filter((th) => !th.pinned)]
}

function threadHtml(thread: CommentThread, lang: Lang): string {
  return [
    `<li class="smc-thread${thread.pinned ? " smc-pinned" : ""}">`,
    thread.pinned ? `<p class="smc-pin">${T[lang].pinned}</p>` : "",
    `<ol class="smc-thread-list">`,
    thread.comments.map((c) => commentHtml(c, lang)).join("\n"),
    `</ol></li>`,
  ].join("")
}

/** The server-rendered discussion. Empty string when the channel has no discussion group. */
export function renderCommentsHtml(view: ThreadView, lang: Lang = "ru"): string {
  if (view.status === "no_discussion") return ""
  const t = T[lang]
  const items = groupThreads(view.comments).map((th) => threadHtml(th, lang)).join("\n")
  const total = view.comments.length + view.more
  return [
    `<section class="smc-discussion" data-seomeow-ext="comments" data-post="${escapeHtml(view.channel)}/${view.postId}">`,
    `<div class="smc-header"><h2 class="smc-title">${t.title}</h2>${total > 0 ? `<span class="smc-count">${t.count(total)}</span>` : ""}</div>`,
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

/**
 * Styles of the list, scoped by the smc- prefix. Colours and radii follow the SeoMeow blog (gray and
 * primary scales of its theme, rounded-xl cards) and are CSS variables, so a site can retint them.
 * Dark only by the page's own switch: a `.dark` ancestor (the blog's) or `data-theme="dark"` on the section.
 * Not by the system setting: a light page with dark comments under it is the bug this avoids.
 */
export const COMMENTS_CSS = `
.smc-discussion{--smc-text:#364153;--smc-strong:#101828;--smc-muted:#6a7282;--smc-border:#e5e7eb;--smc-card:#fff;--smc-pin-bg:#f9fafb;--smc-chip:#f3f4f6;--smc-accent:#2b7fff;--smc-accent-hover:#155dfc;--smc-avatar-bg:#dbeafe;--smc-avatar-fg:#155dfc;--smc-radius:.75rem;margin:2rem 0;font:inherit;color:var(--smc-text);min-width:0}
.dark .smc-discussion,.smc-discussion[data-theme="dark"]{--smc-text:#d1d5dc;--smc-strong:#f3f4f6;--smc-muted:#99a1af;--smc-border:#364153;--smc-card:#030712;--smc-pin-bg:#101828;--smc-chip:#1e2939;--smc-accent:#54a2ff;--smc-accent-hover:#90c5ff;--smc-avatar-bg:#1e2939;--smc-avatar-fg:#90c5ff}
.smc-discussion *{box-sizing:border-box}
.smc-header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem;margin:0 0 1rem}
.smc-title{margin:0;font-size:.875rem;font-weight:700;letter-spacing:.025em;text-transform:uppercase;color:var(--smc-muted)}
.smc-count{display:inline-flex;align-items:center;border-radius:9999px;padding:.125rem .625rem;font-size:.75rem;font-weight:600;background:var(--smc-chip);color:var(--smc-text)}
.smc-list,.smc-thread-list{list-style:none;margin:0;padding:0}
.smc-list{display:flex;flex-direction:column;gap:.75rem}
.smc-thread{border:1px solid var(--smc-border);border-radius:var(--smc-radius);background:var(--smc-card);padding:1rem 1.25rem}
.smc-pinned{background:var(--smc-pin-bg)}
.smc-pin{margin:0 0 .75rem;font-size:.8125rem;font-weight:600;color:var(--smc-muted)}
.smc-pin{display:flex;align-items:center;gap:.375rem}
.smc-pin::before{content:"";flex:none;width:.875rem;height:.875rem;background:var(--smc-accent);-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M16 9V4h1a1 1 0 0 0 0-2H7a1 1 0 0 0 0 2h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3Z'/%3E%3C/svg%3E") center/contain no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M16 9V4h1a1 1 0 0 0 0-2H7a1 1 0 0 0 0 2h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3Z'/%3E%3C/svg%3E") center/contain no-repeat}
.smc-thread-list{display:flex;flex-direction:column;gap:1.25rem}
.smc-comment{min-width:0}
.smc-reply{margin-left:1.25rem;padding-left:1rem;border-left:2px solid var(--smc-border)}
.smc-head{display:flex;align-items:center;gap:.75rem;min-width:0}
.smc-avatar{position:relative;overflow:hidden;flex:none;display:inline-flex;align-items:center;justify-content:center;width:2.25rem;height:2.25rem;border-radius:9999px;background:var(--smc-avatar-bg);color:var(--smc-avatar-fg);font-weight:600;font-size:.9375rem;line-height:1}
.smc-photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}
.smc-who{min-width:0;display:flex;flex-direction:column}
.smc-meta{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem .5rem;min-width:0}
.smc-name{font-weight:600;color:var(--smc-strong);overflow-wrap:anywhere}
.smc-badge{display:inline-flex;align-items:center;border-radius:9999px;padding:.0625rem .5rem;font-size:.6875rem;font-weight:600;background:var(--smc-accent);color:#fff}
.smc-sub{font-size:.8125rem;color:var(--smc-muted)}
.smc-date{color:inherit;text-decoration:none}
.smc-date:hover{color:var(--smc-accent)}
.smc-text{margin-top:.5rem;font-size:1rem;line-height:1.625;overflow-wrap:anywhere;word-break:break-word}
.smc-text a{color:var(--smc-accent)}
.smc-actions{margin-top:.375rem}
.smc-reply-link{display:inline-flex;align-items:center;gap:.25rem;font-size:.875rem;font-weight:500;color:var(--smc-muted);text-decoration:none}
.smc-reply-link::before{content:"";width:.875rem;height:.875rem;background:currentColor;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M21.9 4.6 18.7 19.6c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.5 13.4l-4.7-1.5c-1-.3-1-1 .2-1.5l18.5-7.1c.9-.3 1.6.2 1.4 1.3Z'/%3E%3C/svg%3E") center/contain no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M21.9 4.6 18.7 19.6c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.5 13.4l-4.7-1.5c-1-.3-1-1 .2-1.5l18.5-7.1c.9-.3 1.6.2 1.4 1.3Z'/%3E%3C/svg%3E") center/contain no-repeat}
.smc-reply-link:hover{color:var(--smc-accent)}
.smc-empty{margin:0;color:var(--smc-muted)}
.smc-more{margin:.75rem 0 0}
.smc-more a{color:var(--smc-accent);font-weight:500}
.smc-cta{margin:1rem 0 0}
.smc-cta-link{display:flex;align-items:center;justify-content:center;width:100%;min-height:2.5rem;padding:.5rem 1rem;border:1px solid #d1d5dc;border-radius:var(--smc-radius);color:var(--smc-strong);font-size:.875rem;font-weight:500;text-decoration:none;text-align:center}
.dark .smc-cta-link,[data-theme="dark"] .smc-cta-link{border-color:#364153}
.smc-cta-link:hover{background:var(--smc-chip)}
@media (max-width:480px){.smc-thread{padding:.875rem 1rem}.smc-reply{margin-left:.5rem;padding-left:.75rem}.smc-avatar{width:2rem;height:2rem;font-size:.875rem}}
`.trim()
