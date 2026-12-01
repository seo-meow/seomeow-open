/**
 * Where a post's discussion comes from. Pluggable: the service takes any `CommentsSource`.
 *
 * - `telegramEmbedSource`: Telegram's public discussion widget page. Real data, no key, works for
 *   any public channel with a linked discussion group. Limits: the page shows the latest comments
 *   (up to `comments_limit`, at most 100), comments without text are skipped, and the markup is
 *   Telegram's, not an API.
 * - `fixtureSource`: HTML files on disk (tests and the offline demo).
 * - `mtprotoSource`: crawl-bot over MTProto (`messages.getReplies`), the production path that also
 *   sees deletions and full history. Not built: task C1 in docs/extensions/comments.md.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { parseDiscussionHtml } from "./parse.js"
import type { Thread } from "./types.js"

export interface LoadRequest {
  channel: string
  postId: number
  /** How many latest comments to ask for (1-100). */
  limit: number
  /** The channel's display name, to tell the author's replies from readers'. */
  channelTitle?: string
}

export interface CommentsSource {
  readonly name: string
  load(request: LoadRequest): Promise<Thread>
}

export class SourceError extends Error {
  constructor(
    message: string,
    readonly code: "not_configured" | "not_implemented" | "upstream" | "bad_response",
  ) {
    super(message)
  }
}

const CHANNEL_RE = /^[A-Za-z0-9_]{4,64}$/

export function discussionEmbedUrl(channel: string, postId: number, limit: number): string {
  if (!CHANNEL_RE.test(channel)) throw new SourceError(`not a public channel username: ${channel}`, "bad_response")
  const n = Math.min(Math.max(Math.trunc(limit), 1), 100)
  return `https://t.me/${channel}/${postId}?embed=1&discussion=1&comments_limit=${n}`
}

export function telegramEmbedSource(options: { fetch?: typeof fetch; timeoutMs?: number } = {}): CommentsSource {
  const fetchImpl = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? 15_000
  return {
    name: "telegram-embed",
    async load({ channel, postId, limit, channelTitle }) {
      const url = discussionEmbedUrl(channel, postId, limit)
      const once = async (): Promise<Thread> => {
        let res: Response
        try {
          res = await fetchImpl(url, {
            headers: { "user-agent": "seomeow-ext-comments/0.1 (+https://seomeow.com)", accept: "text/html" },
            signal: AbortSignal.timeout(timeoutMs),
            redirect: "follow",
          })
        } catch (e) {
          throw new SourceError(`t.me did not answer: ${(e as Error).message}`, "upstream")
        }
        if (!res.ok) throw new SourceError(`t.me answered ${res.status}`, "upstream")
        const html = await res.text()
        try {
          return parseDiscussionHtml(html, { channel, postId, channelTitle })
        } catch (e) {
          throw new SourceError((e as Error).message, "bad_response")
        }
      }
      const thread = await once()
      // Seen on 2026-12-01: the same page sometimes comes with an empty name for a commenter. Ask
      // once more and take the names from the second answer; still empty -> "Читатель" downstream.
      if (!thread.comments.some((c) => !c.authorName)) return thread
      const again = await once().catch(() => thread)
      const names = new Map(again.comments.filter((c) => c.authorName).map((c) => [c.id, c] as const))
      return {
        ...thread,
        comments: thread.comments.map((c) => (c.authorName ? c : { ...c, authorName: names.get(c.id)?.authorName ?? "", authorKind: names.get(c.id)?.authorKind ?? c.authorKind })),
      }
    },
  }
}

/**
 * Reads `<dir>/<channel>_<postId>.html`; a missing file is a channel without a discussion group.
 * The bundled fixtures are synthetic (made-up names), shaped like the real page of 2026-12-01.
 */
export function fixtureSource(dir: string): CommentsSource {
  return {
    name: "fixture",
    async load({ channel, postId, channelTitle }) {
      let html: string
      try {
        html = await readFile(join(dir, `${channel}_${postId}.html`), "utf8")
      } catch {
        html = await readFile(join(dir, "no-discussion.html"), "utf8")
      }
      return parseDiscussionHtml(html, { channel, postId, channelTitle })
    },
  }
}

/** The production source, once crawl-bot exposes replies (task C1). Fails loudly until then. */
export function mtprotoSource(env: Readonly<Record<string, string | undefined>> = process.env): CommentsSource {
  return {
    name: "mtproto",
    async load() {
      if (!env.SEOMEOW_COMMENTS_CRAWL_BOT_URL) {
        throw new SourceError(
          "mtproto source is not configured: SEOMEOW_COMMENTS_CRAWL_BOT_URL is empty (and crawl-bot has no replies endpoint yet, task C1)",
          "not_configured",
        )
      }
      throw new SourceError("mtproto source is not built yet: crawl-bot has no replies endpoint (task C1 in docs/extensions/comments.md)", "not_implemented")
    },
  }
}

/** Remembers each post's thread for `ttlMs`, so a busy page does not hit t.me on every view. */
export function cachedSource(inner: CommentsSource, ttlMs: number, now: () => number = Date.now): CommentsSource {
  const cache = new Map<string, { at: number; thread: Thread }>()
  return {
    name: inner.name,
    async load(request) {
      const key = `${request.channel.toLowerCase()}/${request.postId}/${request.limit}`
      const hit = cache.get(key)
      if (hit && now() - hit.at < ttlMs) return hit.thread
      const thread = await inner.load(request)
      cache.set(key, { at: now(), thread })
      if (cache.size > 1000) cache.delete(cache.keys().next().value as string)
      return thread
    },
  }
}

export const FIXTURES_DIR = new URL("../test/fixtures/", import.meta.url).pathname

export function sourceFromEnv(env: Readonly<Record<string, string | undefined>> = process.env, fetchImpl?: typeof fetch): CommentsSource {
  const kind = env.SEOMEOW_COMMENTS_SOURCE ?? "telegram-embed"
  if (kind === "fixture") return fixtureSource(env.SEOMEOW_COMMENTS_FIXTURES ?? FIXTURES_DIR)
  if (kind === "mtproto") return mtprotoSource(env)
  if (kind === "telegram-embed") return telegramEmbedSource({ fetch: fetchImpl })
  throw new SourceError(`unknown SEOMEOW_COMMENTS_SOURCE: ${kind} (telegram-embed, fixture or mtproto)`, "not_configured")
}
