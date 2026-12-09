import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { SeoMeowClient } from "@seomeow/sdk"
import { guardedFetch, resilientFetch } from "../../site-sync/src/blogfetch.js"
import { adapter, hash, prepare, type AdapterOptions, type Env, type Receipt } from "./adapters.js"
import { format, fromApi, PLATFORM_IDS, VARIANTS, type FormatOptions, type Plan, type Platform, type Post, type Schedule } from "./format.js"
/** url, platform and account are labels for reconcile; the key is what deduplicates. */
interface Entry { digest: string; receipts: Receipt[]; pending: boolean; done: boolean; url?: string; platform?: string; account?: string }
type Journal = Record<string, Entry>
/** at: "now", a delay after the blog post ("+30m", "+2h", "+1d") or an ISO time with a zone ("2026-12-10T09:00:00+03:00"). */
export interface TargetOptions extends FormatOptions { at?: string }
export type Targets = Partial<Record<Platform, TargetOptions>>
export interface RunOptions { publish?: boolean; env?: Env; fetch?: typeof fetch; stateDir?: string; options?: Targets; now?: Date; adapter?: AdapterOptions }
/** The journal lives with the package, not in the current directory: a run from another folder must see the same journal. */
export const DEFAULT_STATE = resolve(dirname(fileURLToPath(import.meta.url)), "../state")
/** Journal key: the post's stable API ID (slug changes do not repost), platform and normalized account. */
export const journalKey = (post: Post, platform: Platform, account: string): string => hash(`${post.id}\n${platform}\n${account}`)
export interface Result { plan: Plan; status: "dry-run" | "manual" | "sent" | "already-sent" | "queued" | "scheduled" }
/**
 * Native scheduling in the official APIs, window from the request time:
 * Mastodon `scheduled_at` (at least 5 minutes ahead), Facebook Pages `scheduled_publish_time` (10 minutes to 75 days).
 * A scheduled Mastodon status has no status ID yet, so a thread cannot reply to it: threads use the local queue.
 */
export const NATIVE: Partial<Record<Platform, { min: number; max: number; thread: boolean }>> = {
  mastodon: { min: 5 * 60_000, max: Number.POSITIVE_INFINITY, thread: false },
  facebook: { min: 10 * 60_000, max: 75 * 86_400_000, thread: false },
}
export function publishTime(at: string | undefined, post: Post, now: Date): Date {
  if (!at || at === "now") return now
  const delay = /^\+(\d{1,5})(m|h|d)$/.exec(at)
  if (delay) {
    const created = Date.parse(post.createdAt)
    if (!Number.isFinite(created)) throw new Error("Source post has no valid date")
    return new Date(created + Number(delay[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[delay[2] as "m" | "h" | "d"])
  }
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(at) || !Number.isFinite(Date.parse(at))) throw new Error(`Time "${at}": use now, +30m, +2h, +1d or an ISO time with a zone`)
  return new Date(at)
}
export function scheduleFor(plan: Plan, at: Date, now: Date): Schedule {
  if (plan.mode === "manual") return "reminder"
  const ahead = at.getTime() - now.getTime()
  if (ahead <= 0) return "now"
  const native = NATIVE[plan.platform]
  if (native && (native.thread || plan.parts.length === 1) && ahead >= native.min && ahead <= native.max) return "native"
  return "queue"
}
/** Checks a plan file: {"targets": {platform: options}, "posts": {postUrl: {platform: options}}}. */
export function planOptions(data: unknown, post: Post): Targets {
  const object = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v)
  if (!object(data)) throw new Error("Plan file must be an object")
  const out: Targets = {}
  for (const layer of [data.targets, object(data.posts) ? data.posts[post.url] : undefined]) {
    if (layer === undefined) continue
    if (!object(layer)) throw new Error("Invalid plan file")
    for (const [platform, raw] of Object.entries(layer)) {
      if (!PLATFORM_IDS.includes(platform as Platform) || !object(raw)) throw new Error(`Invalid plan entry: ${platform}`)
      const { at, variant, text, ...rest } = raw
      if (Object.keys(rest).length || (at !== undefined && typeof at !== "string") || (variant !== undefined && !VARIANTS.includes(variant as never)) || (text !== undefined && (!Array.isArray(text) || !text.every(t => typeof t === "string")))) throw new Error(`Invalid plan entry: ${platform}`)
      out[platform as Platform] = { ...out[platform as Platform], ...(at === undefined ? {} : { at }), ...(variant === undefined ? {} : { variant: variant as FormatOptions["variant"] }), ...(text === undefined ? {} : { text: text as string[] }) }
    }
  }
  return out
}
function load(path: string): Journal {
  if (!existsSync(path)) return {}
  const data: unknown = JSON.parse(readFileSync(path, "utf8"))
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid journal")
  for (const e of Object.values(data)) {
    if (!e || typeof e !== "object" || typeof e.digest !== "string" || typeof e.pending !== "boolean" || typeof e.done !== "boolean" || !Array.isArray(e.receipts) || !e.receipts.every((r: Receipt) => typeof r?.id === "string")) throw new Error("Invalid journal entry")
  }
  return data as Journal
}
function save(path: string, state: Journal): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 })
  renameSync(`${path}.tmp`, path)
}
/** Local lock + write-ahead entry: uncertain responses never cause an automatic retry. */
export async function crosspost(post: Post, targets: Platform[], o: RunOptions = {}): Promise<Result[]> {
  if (new Set(targets).size !== targets.length || targets.length === 0) throw new Error("Choose unique targets")
  const now = o.now ?? new Date()
  const plans = targets.map(p => {
    const { at, ...formatting } = o.options?.[p] ?? {}
    const plan = format(post, p, formatting)
    const when = publishTime(at, post, now)
    return { ...plan, publishAt: when.toISOString(), schedule: scheduleFor(plan, when, now) }
  })
  for (const plan of plans) for (const image of plan.images) {
    const u = new URL(image.url)
    if (u.protocol !== "https:" || u.origin !== new URL(post.url).origin || !u.pathname.startsWith("/cdn/")) throw new Error("Images must use the source blog CDN")
  }
  if (!o.publish) return plans.map(plan => ({ plan, status: plan.mode === "manual" ? "manual" : "dry-run" }))
  const fetcher = o.fetch ?? fetch
  const env = o.env ?? process.env
  const adapters = prepare(plans, env, fetcher, o.adapter)
  const dir = resolve(o.stateDir ?? DEFAULT_STATE)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = join(dir, "publish.lock")
  try { mkdirSync(lock) } catch { throw new Error("Journal is locked; check the other process before removing publish.lock") }
  try {
    const path = join(dir, "journal.json")
    const state = load(path)
    const results: Result[] = []
    for (const plan of plans) {
      if (plan.mode === "manual") { results.push({ plan, status: "manual" }); continue }
      const target = adapters.get(plan.platform)!
      const key = journalKey(post, plan.platform, target.account)
      // Journals written by 0.1.0 used the post URL; honour them so an upgrade never reposts.
      const legacy = state[hash(`${post.url}\n${plan.platform}\n${target.account}`)]
      if (legacy?.pending) throw new Error(`${plan.name}: uncertain delivery in an earlier journal entry; run reconcile`)
      if (legacy?.done) { results.push({ plan, status: "already-sent" }); continue }
      // Content only: publishAt for "now" moves with every run and must not mark an unfinished thread as changed.
      const { publishAt: _at, schedule: _schedule, ...content } = plan
      const digest = hash(JSON.stringify(content))
      const prior = state[key]
      if (prior?.pending) throw new Error(`${plan.name}: uncertain delivery in journal ${key}; check the account, then run reconcile`)
      if (prior?.done) { results.push({ plan, status: "already-sent" }); continue }
      // Not due yet: nothing is sent or journaled; the next run (cron or watch) sends it when its time comes.
      if (plan.schedule === "queue") { results.push({ plan, status: "queued" }); continue }
      if (prior && prior.digest !== digest) throw new Error(`${plan.name}: post changed during an unfinished thread; reconcile manually`)
      const entry = state[key] ?? { digest, receipts: [], pending: false, done: false, url: post.url, platform: plan.platform, account: target.account }
      state[key] = entry
      // Every part already confirmed (for example by reconcile --sent): close the entry without sending.
      if (entry.receipts.length >= plan.parts.length) { entry.done = true; save(path, state); results.push({ plan, status: "already-sent" }); continue }
      for (let i = entry.receipts.length; i < plan.parts.length; i++) {
        // pending is set only right before the publishing request (commit), after media and containers are ready.
        const commit = () => { entry.pending = true; save(path, state) }
        const receipt = await target.send(plan.parts[i]!, i === 0 ? plan.images : [], hash(`${key}/${i}`), entry.receipts, post, commit, plan.schedule === "native" ? new Date(plan.publishAt!) : undefined)
        entry.receipts.push(receipt)
        entry.pending = false
        save(path, state)
      }
      entry.done = true
      save(path, state)
      results.push({ plan, status: plan.schedule === "native" ? "scheduled" : "sent" })
    }
    return results
  } finally { rmSync(lock, { recursive: true }) }
}
/**
 * Paged public blog API, newest first. A summary modified before --after cannot be newer, so it is skipped without
 * getPost; the first page where every post is that old ends the scan. On a truncated scan stop before sending anything.
 */
export async function readPosts(blog: string, after: string, fetcher: typeof fetch = resilientFetch()): Promise<Post[]> {
  const date = Date.parse(after)
  if (!Number.isFinite(date)) throw new Error("--after must be an ISO date")
  const client = new SeoMeowClient({ channel: blog, fetch: guardedFetch(fetcher) })
  const details: Post[] = []
  const seen = new Set<string>()
  let page = 0
  for (let pages = 0; ; pages++) {
    if (pages >= 20) throw new Error("More than 1000 new posts after --after; nothing sent. Use a later --after")
    const result = await client.listPosts({ page, size: 50 })
    let fresh = 0
    for (const summary of result.posts) {
      if (seen.has(summary.slug)) continue
      seen.add(summary.slug)
      const modified = Date.parse((summary as { lastModifiedAt?: string }).lastModifiedAt ?? "")
      if (Number.isFinite(modified) && modified <= date) continue
      fresh++
      const d = await client.getPost(summary.slug)
      if (!Number.isFinite(Date.parse(d.createdAt))) throw new Error("Source post has no valid date")
      if (Date.parse(d.createdAt) <= date || d.moderation?.length || d.indexOverride === "NOINDEX") continue
      details.push(fromApi(d, client.baseUrl))
    }
    if (result.nextPage == null || (result.posts.length > 0 && fresh === 0)) break
    if (!Number.isInteger(result.nextPage) || result.nextPage <= page) throw new Error("Invalid source pagination")
    page = result.nextPage
  }
  return details.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}
/**
 * After a lost response: list pending entries, or settle one after checking the account by hand.
 * sent: the part is published, record its ID; retry: it is not published, clear pending so the next run sends it.
 */
export function reconcile(stateDir: string = DEFAULT_STATE, key?: string, action?: { sent: string; cid?: string } | { retry: true }): Array<{ key: string; url?: string; platform?: string; account?: string; part: number }> {
  const dir = resolve(stateDir)
  const path = join(dir, "journal.json")
  const state = load(path)
  if (key) {
    const entry = state[key]
    if (!entry?.pending) throw new Error("No pending entry with this key")
    if (!action) throw new Error("Choose --sent <id> or --retry")
    const lock = join(dir, "publish.lock")
    try { mkdirSync(lock) } catch { throw new Error("Journal is locked; stop the sender first") }
    try {
      if ("sent" in action) { if (!action.sent.trim()) throw new Error("Empty publication ID"); const id = action.sent.trim(); entry.receipts.push({ id, ...(id.startsWith("at://") ? { uri: id } : {}), ...(action.cid ? { cid: action.cid } : {}) }) }
      entry.pending = false
      save(path, state)
    } finally { rmSync(lock, { recursive: true }) }
  }
  return Object.entries(state).filter(([, e]) => e.pending).map(([k, e]) => ({ key: k, url: e.url, platform: e.platform, account: e.account, part: e.receipts.length + 1 }))
}
export function preflight(targets: Platform[], env: Env, fetcher: typeof fetch = fetch): void {
  for (const target of targets) if (["bluesky", "mastodon", "threads", "linkedin", "facebook"].includes(target)) adapter(target, env, fetcher)
}
