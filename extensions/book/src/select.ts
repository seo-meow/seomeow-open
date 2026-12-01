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
  truncated: boolean
}

export interface SelectOptions {
  /** Most posts in one book (a guard for huge archives). Default 400. */
  maxPosts?: number
  /** Parallel `getPost` requests. Default 4. */
  concurrency?: number
  /** Most pages walked in a listing. Default 60. */
  maxPages?: number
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

async function listAll(walk: (page: number) => Promise<{ posts: { slug: string }[]; nextPage?: number | null }>, maxPages: number): Promise<string[]> {
  const slugs: string[] = []
  let page: number | null | undefined = 0
  for (let i = 0; page !== null && page !== undefined && i < maxPages; i++) {
    const res = await walk(page)
    slugs.push(...res.posts.map((p) => p.slug))
    page = res.nextPage
  }
  return slugs
}

async function candidates(client: SeoMeowClient, scope: BookScope, maxPages: number): Promise<{ slugs: string[]; via: Selection["via"] }> {
  if (scope.tags?.length) {
    const all: string[] = []
    for (const tag of scope.tags) all.push(...(await listAll((page) => client.listPostsByTag(tag, { page, size: 50 }), maxPages)))
    return { slugs: [...new Set(all)], via: "tags" }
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
        const res = await client.searchPosts({ filter: { createdAt }, page, size: 50 })
        slugs.push(...res.page.map((r) => r.slug))
        page = res.next
      }
      return { slugs: [...new Set(slugs)], via: "search" }
    } catch {
      const slugs = await listAll((page) => client.listPosts({ page, size: 50 }), maxPages)
      return { slugs: [...new Set(slugs)], via: "list-after-search-error" }
    }
  }
  return { slugs: [...new Set(await listAll((page) => client.listPosts({ page, size: 50 }), maxPages))], via: "list" }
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
  const { slugs, via } = await candidates(client, scope, opts.maxPages ?? 60)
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
  return { posts: truncated ? kept.slice(0, maxPosts) : kept, excluded, via, forward_mark_available: markSeen, candidates: slugs.length, truncated }
}
