/**
 * The channel's posts as plain text, through the public API only (@seomeow/sdk): every page of
 * `GET /posts` (newest first), then each post in full (`GET /posts/<slug>`, a few at a time).
 * Ads (`moderation` ADS: found automatically, USER_ADS: marked by hand) and posts hidden by
 * moderation (TERMS_VIOLATION) are left out before anything else sees them.
 *
 * Limits, never silent: at most `maxPosts` posts (the newest; `truncated` and `listed` say "the
 * latest N of M"), at most `maxPages` listing pages (`list_complete` false when the API still had
 * a next page). No Node-only imports: the MCP server bundles this file.
 */
import { contentToText, type PostDetails, type SeoMeowClient } from "@seomeow/sdk"

export interface CorpusPost {
  slug: string
  url: string
  title: string
  createdAt: string
  tags: string[]
  text: string
  /** The Telegram message number (the number at the start of the slug), for views; null if none. */
  tgId: number | null
}

export interface Corpus {
  version: 1
  blog: string
  channel: { name: string; description: string; telegram: string | null; subscribers: number | null }
  collected_at: string
  /** Oldest first. */
  posts: CorpusPost[]
  excluded: { ads: string[]; violation: string[]; failed: { slug: string; error: string }[] }
  /** Posts the listing returned (before the rules and the cut). */
  listed: number
  max_posts: number
  truncated: boolean
  list_complete: boolean
}

export interface CollectOptions {
  maxPosts?: number
  maxPages?: number
  pageSize?: number
  concurrency?: number
  now?: () => Date
}

export function telegramPostId(slug: string): number | null {
  const m = /^(\d+)-/.exec(slug) ?? /^(\d+)$/.exec(slug)
  return m ? Number(m[1]) : null
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

export function toCorpusPost(client: SeoMeowClient, p: PostDetails): CorpusPost {
  return {
    slug: p.slug,
    url: client.postUrl(p.slug),
    title: (p.title ?? "").trim(),
    createdAt: p.createdAt,
    tags: (p.tags ?? []).map((t) => t.displayName),
    text: contentToText(p.content),
    tgId: telegramPostId(p.slug),
  }
}

export async function collectCorpus(client: SeoMeowClient, opts: CollectOptions = {}): Promise<Corpus> {
  const maxPosts = opts.maxPosts ?? 500
  const maxPages = opts.maxPages ?? 40
  const size = opts.pageSize ?? 50
  const channel = await client.getChannel()
  const slugs: string[] = []
  let page: number | null | undefined = 0
  for (let i = 0; page !== null && page !== undefined && i < maxPages; i++) {
    const res = await client.listPosts({ page, size })
    slugs.push(...res.posts.map((p) => p.slug))
    page = res.nextPage
  }
  const unique = [...new Set(slugs)]
  const take = unique.slice(0, maxPosts)
  const excluded: Corpus["excluded"] = { ads: [], violation: [], failed: [] }
  const fetched = await mapLimit(take, opts.concurrency ?? 4, async (slug) => {
    try {
      return await client.getPost(slug)
    } catch (e) {
      excluded.failed.push({ slug, error: (e as Error).message })
      return null
    }
  })
  const posts: CorpusPost[] = []
  for (const p of fetched) {
    if (!p) continue
    const types = new Set((p.moderation ?? []).map((m) => m.type))
    if (types.has("ADS") || types.has("USER_ADS")) excluded.ads.push(p.slug)
    else if (types.has("TERMS_VIOLATION")) excluded.violation.push(p.slug)
    else posts.push(toCorpusPost(client, p))
  }
  posts.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.slug.localeCompare(b.slug))
  return {
    version: 1,
    blog: client.baseUrl,
    channel: {
      name: channel.name,
      description: channel.description ?? "",
      telegram: channel.tgChannelName || null,
      subscribers: typeof channel.subscribers === "number" ? channel.subscribers : null,
    },
    collected_at: (opts.now?.() ?? new Date()).toISOString(),
    posts,
    excluded,
    listed: unique.length,
    max_posts: maxPosts,
    truncated: unique.length > maxPosts,
    list_complete: page === null || page === undefined,
  }
}
