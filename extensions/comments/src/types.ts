/**
 * The data model of the comments extension. A thread is the discussion of one channel post: the
 * replies to it in the channel's linked discussion group, as a source read them.
 *
 * Privacy: a comment carries the commenter's display name and, unless `show_avatars` is off or
 * names are anonymous, their profile photo as Telegram shows it under the comment (owner's
 * decision of 2026-12-01: photos make the discussion feel real). No Telegram user id, username,
 * profile link or phone ever enters this model. The photo reaches the page only as a copy the
 * service keeps (avatars.ts): Telegram's temporary photo link never reaches HTML, JSON or JSON-LD.
 */

/** Who wrote a comment, as far as the source can tell. */
export type AuthorKind =
  /** A reader (a Telegram user, or a chat the source cannot tell apart from one). */
  | "reader"
  /** The channel itself: the author replied as the channel. */
  | "channel"

export interface RawComment {
  /** The comment's message id in the discussion group (stable, used for hide and approve). */
  id: number
  /** The comment it replies to, or null when it replies to the post itself. */
  replyTo: number | null
  /** Display name as Telegram shows it ("First Last"), never a username or id. */
  authorName: string
  authorKind: AuthorKind
  /** Plain text: line breaks kept, markup and emoji images reduced to characters. */
  text: string
  /** http(s) links found in the text, in order. */
  links: string[]
  /** ISO 8601. */
  date: string
  edited: boolean
  /** Telegram's (temporary) link to the commenter's photo, when the page shows one. Never output. */
  photoUrl?: string
}

export type ThreadStatus =
  /** The channel has a linked discussion group and the post has comments. */
  | "ok"
  /** The group exists but nobody has commented yet. */
  | "empty"
  /** No linked discussion group (or Telegram does not open it): nothing to show. */
  | "no_discussion"

export interface Thread {
  /** Channel username without @. */
  channel: string
  /** Telegram id of the channel post. */
  postId: number
  /** The channel's display name, when the caller knew it (shown for the author's replies). */
  channelTitle?: string
  status: ThreadStatus
  /** Total comments as Telegram counts them (may exceed `comments.length`), null if unknown. */
  total: number | null
  /** Comments without text (stickers, photos, voice) that v1 does not show. */
  skippedNonText: number
  comments: RawComment[]
}

/** Settings of one installation. Names and defaults follow registry/extensions/comments/extension.yaml. */
export interface CommentsSettings {
  /** How the discussion appears: the official Telegram widget, or a server-rendered list. */
  view: "telegram_widget" | "list"
  /** list only: full name, first word of it, or "Reader". */
  show_names: "full" | "first_name" | "anonymous"
  /** list only: shorter comments are hidden (the channel's own replies are always shown). */
  min_length: number
  /** list only: replace links with a marker; when false they stay with rel="ugc nofollow". */
  hide_links: boolean
  /** list only: automatic spam rules, or only comments the owner approved. */
  moderation: "auto_spam_filter" | "manual"
  /** At most this many comments under a post (list) or loaded by the widget. */
  max_per_post: number
  /** list only: commenters' photos from Telegram (off with anonymous names). */
  show_avatars: boolean
}

/** A comment after the settings and moderation: what a reader may see. */
export interface ShownComment {
  id: number
  /** The shown comment this one answers, null for a top-level comment (or when its parent is hidden). */
  parentId: number | null
  name: string
  isAuthor: boolean
  /** Text with links either removed (hide_links) or kept as plain URLs. */
  text: string
  links: string[]
  date: string
  edited: boolean
  /** Link to the comment in Telegram. */
  url: string
  /** The photo's address on this service (`/avatars/<sha256>.<ext>`), when there is one. */
  avatar?: string
  /** Internal: Telegram's photo link, set by moderation and replaced by `avatar` before output. */
  photoSource?: string
}

export interface ThreadView {
  channel: string
  postId: number
  status: ThreadStatus
  /** Link to the post in Telegram (the "Обсудить в Telegram" target). */
  discussionUrl: string
  comments: ShownComment[]
  /** Comments Telegram has that are not shown here (limit, filters, non-text). */
  more: number
  /** Why comments were hidden, for the owner (never rendered for readers). */
  hidden: { id: number; reason: HiddenReason }[]
}

export type HiddenReason = "too_short" | "invite_link" | "too_many_links" | "repeated" | "owner_hidden" | "parent_hidden" | "not_approved" | "limit"
