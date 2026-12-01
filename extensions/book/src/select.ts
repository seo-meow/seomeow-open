/**
 * Which posts go into the book, through the public API only (@seomeow/sdk):
 *
 *   tags      `GET /posts/by-tag/<tag>` for each tag, merged without repeats ("at least one tag";
 *             the open search requires every tag at once)
 *   period    `GET /posts/search` with `createdAt Between` (a GET with a JSON body: Node only);
 *             if search fails, every page of `GET /posts`
 *   neither   every page of `GET /posts`
 *
 * Then each post in full (`GET /posts/<slug>`, a few at a time) and the rules, before any model:
 * the period again on `createdAt` (dates inclusive, UTC), ads out (`moderation` ADS: found
 * automatically, USER_ADS: marked by hand), TERMS_VIOLATION out, forwarded posts out when the post
 * carries a forward mark. The public API has no such mark today (backend task B1), so the count of
 * forwarded posts is reported as "not marked" rather than 0. Oldest first.
 *
 * Limits, never silent: at most `maxPosts` posts go into the book (the oldest ones; `matched` keeps
 * the full count so the summary can say "the first N of M"), and a listing walks at most `maxPages`
 * pages (`list_complete` is false when the API still had a next page).
 */
import type { PostDetails, SeoMeowClient } from "@seomeow/sdk"

import type { BookScope } from "./state.js"

export interface Excluded {
  ads: string[]
  violation: string[]
  forwarded: string[]
  out_of_period: string[]
  failed: { slug: string; error: string }[]
}

export interface Selection {
  posts: PostDetails[]
  excluded: Excluded
  /** How the candidate list was built: tags, search, list (or list after a failed search). */
  via: "tags" | "search" | "list" | "list-after-search-error"
  /** true when the public API exposes no forward mark at all (so forwarded posts may slip in). */
  forward_mark_available: boolean
  candidates: number
  /** Posts that passed every rule, before the `maxPosts` cut. */
  matched: number
  /** The cut applied: `posts` holds the oldest `max_posts` of `matched`. */
  max_posts: number
  truncated: boolean
  /** false when a listing stopped at `maxPages` while the API still had a next page. */
  list_complete: boolean
  max_pages: number
  page_size: number
}

export interface SelectOptions {
  /** Most posts in one book (a guard for huge archives). Default 400. */
  maxPosts?: number
  /** Parallel `getPost` requests. Default 4. */
  concurrency?: number
  /** Most pages walked in a listing. Default 60. */
  maxPages?: number
  /** Posts per listing page. Default 50. */
  pageSize?: number
}

const dayStart = (d: string) => `${d}T00:00:00Z`
const dayEnd = (d: string) => `${d}T23:59:59Z`

export function inPeriod(createdAt: string, scope: BookScope): boolean {
  const t = Date.parse(createdAt)
  if (Number.isNaN(t)) return false
  if (scope.from && t < Date.parse(dayStart(scope.from))) return false
  if (scope.to && t > Date.parse(dayEnd(scope.to))) return false
  return true
}

/** The forward mark, if the API ever exposes one (B1 proposes `forwarded`). */
export function isForwarded(p: PostDetails): boolean | undefined {
  const r = p as unknown as Record<string, unknown>
  if (typeof r.forwarded === "boolean") return r.forwarded
  if (r.forwardOrigin !== undefined || r.forward_origin !== undefined) return Boolean(r.forwardOrigin ?? r.forward_origin)
  return undefined
}

interface Listed {
  slugs: string[]
  complete: boolean
}

async function listAll(walk: (page: number) => Promise<{ posts: { slug: string }[]; nextPage?: number | null }>, maxPages: number): Promise<Listed> {
  const slugs: string[] = []
  let page: number | null | undefined = 0
  for (let i = 0; page !== null && page !== undefined && i < maxPages; i++) {
    const res = await walk(page)
    slugs.push(...res.posts.map((p) => p.slug))
    page = res.nextPage
  }
  return { slugs, complete: page === null || page === undefined }
}

async function candidates(client: SeoMeowClient, scope: BookScope, maxPages: number, size: number): Promise<{ slugs: string[]; via: Selection["via"]; complete: boolean }> {
  if (scope.tags?.length) {
    const all: string[] = []
    let complete = true
    for (const tag of scope.tags) {
      const l = await listAll((page) => client.listPostsByTag(tag, { page, size }), maxPages)
      all.push(...l.slugs)
      complete &&= l.complete
    }
    return { slugs: [...new Set(all)], via: "tags", complete }
  }
  if (scope.from || scope.to) {
    const createdAt =
      scope.from && scope.to
        ? { type: "Between" as const, from: dayStart(scope.from), to: dayEnd(scope.to) }
        : scope.from
          ? { type: "After" as const, timestamp: dayStart(scope.from) }
          : { type: "Before" as const, timestamp: dayEnd(scope.to!) }
    try {
      const slugs: string[] = []
      let page: number | null | undefined = 0
      for (let i = 0; page !== null && page !== undefined && i < maxPages; i++) {
        const res = await client.searchPosts({ filter: { createdAt }, page, size })
        slugs.push(...res.page.map((r) => r.slug))
        page = res.next
      }
      return { slugs: [...new Set(slugs)], via: "search", complete: page === null || page === undefined }
    } catch {
      const l = await listAll((page) => client.listPosts({ page, size }), maxPages)
      return { slugs: [...new Set(l.slugs)], via: "list-after-search-error", complete: l.complete }
    }
  }
  const l = await listAll((page) => client.listPosts({ page, size }), maxPages)
  return { slugs: [...new Set(l.slugs)], via: "list", complete: l.complete }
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

export async function selectPosts(client: SeoMeowClient, scope: BookScope, opts: SelectOptions = {}): Promise<Selection> {
  const maxPosts = opts.maxPosts ?? 400
  const maxPages = opts.maxPages ?? 60
  const pageSize = opts.pageSize ?? 50
  const { slugs, via, complete } = await candidates(client, scope, maxPages, pageSize)
  const excluded: Excluded = { ads: [], violation: [], forwarded: [], out_of_period: [], failed: [] }
  const fetched = await mapLimit(slugs, opts.concurrency ?? 4, async (slug) => {
    try {
      return await client.getPost(slug)
    } catch (e) {
      excluded.failed.push({ slug, error: (e as Error).message })
      return null
    }
  })
  let markSeen = false
  const kept: PostDetails[] = []
  for (const p of fetched) {
    if (!p) continue
    if (!inPeriod(p.createdAt, scope)) {
      excluded.out_of_period.push(p.slug)
      continue
    }
    const types = new Set((p.moderation ?? []).map((m) => m.type))
    if (types.has("ADS") || types.has("USER_ADS")) {
      excluded.ads.push(p.slug)
      continue
    }
    if (types.has("TERMS_VIOLATION")) {
      excluded.violation.push(p.slug)
      continue
    }
    const fwd = isForwarded(p)
    if (fwd !== undefined) markSeen = true
    if (fwd) {
      excluded.forwarded.push(p.slug)
      continue
    }
    kept.push(p)
  }
  kept.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.slug.localeCompare(b.slug))
  const truncated = kept.length > maxPosts
  return {
    posts: truncated ? kept.slice(0, maxPosts) : kept,
    excluded,
    via,
    forward_mark_available: markSeen,
    candidates: slugs.length,
    matched: kept.length,
    max_posts: maxPosts,
    truncated,
    list_complete: complete,
    max_pages: maxPages,
    page_size: pageSize,
  }
}
