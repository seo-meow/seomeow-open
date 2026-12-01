/**
 * Thread + settings + owner decisions -> what a reader may see. Pure: no I/O, no clock.
 *
 * Order of the rules, for each comment (the channel's own replies skip the spam rules):
 * 1. hidden by the owner -> owner_hidden; a reply to a comment the owner hid (at any depth) ->
 *    parent_hidden: the reply quotes it and makes no sense alone
 * 2. moderation "manual" and not approved by the owner -> not_approved
 * 3. moderation "auto_spam_filter": invite link (t.me/+..., t.me/joinchat) -> invite_link;
 *    more than 2 links -> too_many_links; the same text from the same name already shown -> repeated
 * 4. shorter than min_length (whitespace ignored) -> too_short
 * 5. beyond max_per_post -> limit
 *
 * A reply whose comment is hidden by rules 2-5 (or not in the thread at all) stays, shown as a
 * top-level comment (`parentId: null`): no indent in the list and a root `Comment` in JSON-LD.
 */
import type { CommentsSettings, HiddenReason, ShownComment, Thread, ThreadView } from "./types.js"

export interface OwnerDecisions {
  /** Comment ids the owner hid from the site (they stay in Telegram). */
  hidden: ReadonlySet<number>
  /** Comment ids the owner approved (used by moderation "manual"). */
  approved: ReadonlySet<number>
}

export const NO_DECISIONS: OwnerDecisions = { hidden: new Set(), approved: new Set() }

export const READER_LABEL = { ru: "Читатель", en: "Reader" } as const

const INVITE = /(?:t\.me|telegram\.me|telegram\.dog)\/(?:\+|joinchat\/)/i
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"]+/gi
export const LINK_HIDDEN = { ru: "[ссылка скрыта]", en: "[link hidden]" } as const

export function postUrl(channel: string, postId: number): string {
  return `https://t.me/${encodeURIComponent(channel)}/${postId}`
}

export function displayName(name: string, mode: CommentsSettings["show_names"], lang: "ru" | "en" = "ru"): string {
  const trimmed = name.trim()
  if (mode === "anonymous" || !trimmed) return READER_LABEL[lang]
  if (mode === "first_name") return trimmed.split(/\s+/)[0] ?? READER_LABEL[lang]
  return trimmed
}

function visibleLength(text: string): number {
  return [...text.replace(/\s+/g, "")].length
}

export function buildView(
  thread: Thread,
  settings: CommentsSettings,
  decisions: OwnerDecisions = NO_DECISIONS,
  lang: "ru" | "en" = "ru",
): ThreadView {
  const discussionUrl = postUrl(thread.channel, thread.postId)
  const hidden: ThreadView["hidden"] = []
  const shown: ShownComment[] = []
  const shownIds = new Set<number>()
  const seenTexts = new Set<string>()
  const ownerHidden = new Set<number>()

  for (const c of thread.comments) {
    const isAuthor = c.authorKind === "channel"
    let reason: HiddenReason | null = null
    const textKey = `${c.authorName}\u0000${c.text.trim().toLowerCase()}`
    // A link whose text is its URL appears both in `links` and in the text: count it once.
    const allLinks = Math.max(c.links.length, c.text.match(URL_IN_TEXT)?.length ?? 0)
    if (decisions.hidden.has(c.id)) reason = "owner_hidden"
    else if (c.replyTo !== null && ownerHidden.has(c.replyTo)) reason = "parent_hidden"
    else if (settings.moderation === "manual" && !decisions.approved.has(c.id)) reason = "not_approved"
    else if (!isAuthor && settings.moderation === "auto_spam_filter") {
      if (INVITE.test(c.text) || c.links.some((l) => INVITE.test(l))) reason = "invite_link"
      else if (allLinks > 2) reason = "too_many_links"
      else if (seenTexts.has(textKey)) reason = "repeated"
    }
    if (!reason && !isAuthor && visibleLength(c.text) < settings.min_length) reason = "too_short"
    if (!reason && shown.length >= settings.max_per_post) reason = "limit"
    if (reason) {
      if (reason === "owner_hidden" || reason === "parent_hidden") ownerHidden.add(c.id)
      hidden.push({ id: c.id, reason })
      continue
    }
    seenTexts.add(textKey)
    const text = settings.hide_links ? c.text.replace(URL_IN_TEXT, LINK_HIDDEN[lang]) : c.text
    shown.push({
      id: c.id,
      parentId: c.replyTo !== null && shownIds.has(c.replyTo) ? c.replyTo : null,
      name: isAuthor ? (thread.channelTitle ?? c.authorName) : displayName(c.authorName, settings.show_names, lang),
      isAuthor,
      text,
      links: settings.hide_links ? [] : c.links.filter((l) => /^https?:\/\//i.test(l)),
      date: c.date,
      edited: c.edited,
      url: `${discussionUrl}?comment=${c.id}`,
      ...(c.photoUrl && settings.show_avatars && settings.show_names !== "anonymous" ? { photoSource: c.photoUrl } : {}),
    })
    shownIds.add(c.id)
  }
  const total = thread.total ?? thread.comments.length + thread.skippedNonText
  return {
    channel: thread.channel,
    postId: thread.postId,
    status: thread.status,
    discussionUrl,
    comments: shown,
    more: Math.max(0, total - shown.length),
    hidden,
  }
}
