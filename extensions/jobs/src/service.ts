/**
 * The jobs service: reads a channel, leaves out ads and hidden posts, turns the vacancy posts into
 * vacancies and writes the portal. Read-only: it never writes to SeoMeow or Telegram.
 *
 * Two sources of posts. The main one is the blog's public API (@seomeow/sdk): the latest posts and
 * the posts under vacancy tags (#вакансия, #jobs, #hiring...). When the channel has no SeoMeow blog
 * yet (the API answers 404 channel-not-found), the public Telegram preview t.me/s/<channel> is read
 * instead (src/telegram.ts), so an owner can see the site before connecting.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"

import { createClient, type PostDetails, postUrl, SeoMeowError } from "@seomeow/sdk"

import { exclusion, VACANCY_TAG } from "./detect.js"
import { jobsFromPost } from "./jobs.js"
import { readSnapshot, snapshotPosts } from "./snapshot.js"
import { CHANNEL_RE, FeedError, type FeedOptions, readFeed } from "./telegram.js"
import { googleGaps } from "./jsonld.js"
import type { Provider } from "./model.js"
import { type ChannelPhoto, writeSite } from "./site.js"
import type { Job } from "./types.js"

export class BlogError extends Error {}

export type SourceKind = "auto" | "api" | "telegram" | "snapshot"

export interface BuildOptions {
  blog: string
  /** The Telegram username for the t.me/s source (by default the blog's subdomain). */
  telegram?: string
  /** auto (default): the blog API, then t.me/s when the blog does not exist; api; telegram; snapshot (a saved copy of t.me/s, src/snapshot.ts). */
  source?: SourceKind
  provider: Provider
  outDir: string
  fetch?: typeof fetch
  /** How many of the latest posts to read (vacancy-tag posts come on top). Default 100. */
  scanPosts?: number
  /** t.me/s only: how many latest posts to read instead of scanPosts; "all" reads the whole archive (pauses between pages). */
  readLimit?: number | "all"
  /** t.me/s only: progress of a long read. */
  onProgress?: FeedOptions["onProgress"]
  validDays?: number
  publicBase?: string
  now?: Date
  concurrency?: number
  /** Progress lines (the CLI prints them). */
  log?: (s: string) => void
  /** A public demo from a saved copy: masked contacts, noindex, no apply, no JobPosting (src/site.ts). */
  showcase?: boolean
}

/** Where the posts came from, in one shape for both sources. */
export interface ChannelSource {
  kind: "blog" | "telegram"
  name: string
  username?: string
  description?: string
  photoUrl?: string
  subscribers?: number
  /** The blog, or https://t.me/<channel> when there is no blog. */
  home: string
  postUrl: (slug: string) => string
  posts: PostDetails[]
  failed: { slug: string; error: string }[]
  /** Why the second source was used. */
  note?: string
  /** The channel photo, when it is already at hand (a saved copy). */
  photo?: ChannelPhoto
  /** A saved copy: when it was read. */
  readAt?: string
}

export interface BuildReport {
  source: ChannelSource["kind"]
  source_note?: string
  blog: string
  channel: string
  provider: string
  model: string
  demo: boolean
  posts_read: number
  excluded: { ads: string[]; hidden: string[]; not_vacancy: number; not_vacancy_posts: { slug: string; score: number }[]; failed: { slug: string; error: string }[] }
  vacancy_posts: string[]
  vacancies: number
  open: number
  closed: number
  stale: number
  google_ready: number
  model_errors: string[]
  model_warnings: number
  files: number
  site: string
  /**
   * false: some posts could not be read and a site from an earlier build was left as it was, so its
   * vacancies are not lost (the CLI exits with 1 either way when posts failed).
   */
  site_written: boolean
}

async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

export async function collectBlog(o: Pick<BuildOptions, "blog" | "fetch" | "scanPosts" | "concurrency">): Promise<ChannelSource> {
  const client = createClient({ channel: o.blog, fetch: o.fetch })
  // One retry on a failed connection: the blogs' host has two addresses and one may time out.
  const api = async <T>(what: string, call: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call()
      } catch (e) {
        const msg = (e as Error).message
        if (attempt >= 1 || !/failed|timeout|ECONN|fetch/i.test(msg)) throw new BlogError(`${what}: ${msg}`, { cause: e })
      }
    }
  }
  const channel = await api("channel", () => client.getChannel())
  const limit = o.scanPosts ?? 100
  const slugs: string[] = []
  for (let page = 0; slugs.length < limit; page++) {
    const res = await api("posts", () => client.listPosts({ page, size: Math.min(50, limit) }))
    slugs.push(...res.posts.map((p) => p.slug))
    if (!res.posts.length || res.nextPage === null || res.nextPage === undefined) break
  }
  const tags = await api("tags", () => client.listTags())
  for (const t of tags.tags.filter((x) => VACANCY_TAG.test(x.slug))) {
    const res = await api(`tag ${t.slug}`, () => client.listPostsByTag(t.slug, { size: 50 }))
    slugs.push(...res.posts.map((p) => p.slug))
  }
  const unique = [...new Set(slugs)]
  const failed: { slug: string; error: string }[] = []
  const posts = await mapLimit(unique, o.concurrency ?? 4, async (slug) => {
    // One retry: a blog host with a dead address times out now and then.
    for (let attempt = 0; ; attempt++) {
      try {
        return await client.getPost(slug)
      } catch (e) {
        if (attempt >= 1) {
          failed.push({ slug, error: (e as Error).message })
          return null
        }
      }
    }
  })
  const home = channel.baseLink || o.blog
  return {
    kind: "blog",
    name: channel.name,
    username: channel.tgChannelName,
    description: channel.description,
    photoUrl: channel.image ? new URL(channel.image, home).toString() : undefined,
    subscribers: channel.subscribers,
    home,
    postUrl: (slug) => postUrl(home, slug),
    posts: posts.filter((p): p is PostDetails => !!p),
    failed,
  }
}

export async function collectTelegram(username: string, o: Pick<BuildOptions, "fetch" | "scanPosts" | "readLimit" | "onProgress">, note?: string): Promise<ChannelSource> {
  try {
    const feed = await readFeed(username, { fetch: o.fetch, limit: o.readLimit ?? o.scanPosts ?? 100, onProgress: o.onProgress })
    return {
      kind: "telegram",
      name: feed.channel.name,
      username,
      description: feed.channel.description,
      photoUrl: feed.channel.photo,
      subscribers: feed.channel.subscribers,
      home: feed.channel.url,
      postUrl: (slug) => `https://t.me/${username}/${slug}`,
      posts: feed.posts,
      failed: [],
      note,
    }
  } catch (e) {
    throw new BlogError(e instanceof FeedError ? e.message : `t.me/s/${username}: ${(e as Error).message}`)
  }
}

/** The blog's subdomain is the Telegram username of a SeoMeow channel. */
export function usernameOf(blog: string): string | undefined {
  const m = /^https:\/\/([A-Za-z0-9_-]+)\.seomeow\.com\/?$/i.exec(blog.replace(/\/+$/, ""))
  return m && CHANNEL_RE.test(m[1]!) ? m[1] : undefined
}

export async function collectPosts(o: Pick<BuildOptions, "blog" | "telegram" | "source" | "fetch" | "scanPosts" | "readLimit" | "onProgress" | "concurrency">): Promise<ChannelSource> {
  const source = o.source ?? "auto"
  const username = o.telegram ?? usernameOf(o.blog)
  if (source === "telegram") {
    if (!username) throw new BlogError(`no Telegram username for ${o.blog}: pass --channel <username>`)
    return collectTelegram(username, o)
  }
  if (source === "snapshot") {
    const saved = username ? readSnapshot(username) : undefined
    if (!saved) throw new BlogError(`no saved copy of ${username ?? o.blog}: npm run snapshot -- --channel <username>`)
    const { snapshot: s, photo } = saved
    return {
      kind: "telegram",
      name: s.channel.name,
      username: s.channel.username,
      description: s.channel.description,
      subscribers: s.channel.subscribers,
      home: s.channel.url,
      postUrl: (slug) => `https://t.me/${s.channel.username}/${slug}`,
      posts: snapshotPosts(s),
      failed: [],
      note: `posts from the saved copy of ${s.source} read ${s.read_at.slice(0, 10)}`,
      photo,
      readAt: s.read_at,
    }
  }
  try {
    return await collectBlog(o)
  } catch (e) {
    const notFound = e instanceof BlogError && e.cause instanceof SeoMeowError && e.cause.status === 404
    if (source === "auto" && notFound && username) return collectTelegram(username, o, `${o.blog} has no SeoMeow blog (404 channel-not-found): posts from the public preview t.me/s/${username}`)
    throw e
  }
}

const PHOTO_HOST = /^https:\/\/([a-z0-9-]+\.)*(telesco\.pe|telegram\.org|t\.me|seomeow\.com)\//i

/** The channel photo into the site itself (no requests to Telegram from the reader's browser). */
async function fetchPhoto(url: string | undefined, f: typeof fetch): Promise<ChannelPhoto | undefined> {
  if (!url || !PHOTO_HOST.test(url)) return undefined
  try {
    const res = await f(url, { signal: AbortSignal.timeout(15_000) })
    const type = res.headers.get("content-type") ?? ""
    if (!res.ok || !/^image\/(jpeg|png|webp)/.test(type)) return undefined
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length > 2_000_000) return undefined
    return { bytes, ext: type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg" }
  } catch {
    return undefined
  }
}

export async function buildPortal(o: BuildOptions): Promise<{ report: BuildReport; jobs: Job[] }> {
  const log = o.log ?? (() => {})
  const src = await collectPosts(o)
  // A saved copy is built as of the day it was read.
  const now = o.now ?? (src.readAt ? new Date(src.readAt) : new Date())
  const posts = src.posts
  if (src.note) log(src.note)
  log(`${src.name}: ${posts.length} posts read`)
  const excluded: BuildReport["excluded"] = { ads: [], hidden: [], not_vacancy: 0, not_vacancy_posts: [], failed: src.failed }
  const jobs: Job[] = []
  const vacancyPosts: string[] = []
  const modelErrors: string[] = []
  for (const post of [...posts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const ex = exclusion(post)
    if (ex === "ad") {
      excluded.ads.push(post.slug)
      continue
    }
    if (ex === "hidden") {
      excluded.hidden.push(post.slug)
      continue
    }
    const r = await jobsFromPost(post, { blog: src.home, channelName: src.name, channelUsername: src.username, channelAbout: src.description, postUrl: src.postUrl, provider: o.provider, validDays: o.validDays ?? 30, now })
    modelErrors.push(...r.errors)
    if (!r.vacancy) {
      excluded.not_vacancy++
      // The ids show in the report, so a missed vacancy is easy to spot and check.
      excluded.not_vacancy_posts.push({ slug: post.slug, score: r.score })
      continue
    }
    vacancyPosts.push(post.slug)
    jobs.push(...r.jobs)
    log(`  ${post.slug}: ${r.jobs.length} ${r.jobs.length === 1 ? "vacancy" : "vacancies"}`)
  }
  const blog = src.home
  // A post that failed to load is not a post without a vacancy: an earlier site stays rather than lose its pages.
  const keepOld = src.failed.length > 0 && existsSync(join(o.outDir, "jobs.json"))
  if (src.failed.length) log(`${src.failed.length} posts could not be read (${src.failed.map((f) => f.slug).join(", ")}): ${keepOld ? `the site in ${o.outDir} is left as it was` : "the site is written without them"}`)
  const futureBlog = src.kind === "blog" ? blog : src.username ? `https://${src.username.toLowerCase()}.seomeow.com` : blog
  const files = keepOld
    ? []
    : writeSite(o.outDir, {
    channelName: src.name,
    blog,
    publicBase: o.publicBase ?? `${futureBlog.replace(/\/+$/, "")}/jobs`,
    jobs,
    demo: o.provider.demo,
    provider: o.provider.demo ? "rules (no model)" : `${o.provider.id}:${o.provider.model}`,
    generatedAt: now.toISOString(),
    channel: { kind: src.kind, username: src.username, description: src.description, subscribers: src.subscribers, telegram: src.username ? `https://t.me/${src.username}` : undefined },
    photo: src.photo ?? (await fetchPhoto(src.photoUrl, o.fetch ?? fetch)),
    ...(o.showcase ? { showcase: true } : {}),
  })
  const count = (s: Job["status"]) => jobs.filter((j) => j.status === s).length
  return {
    jobs,
    report: {
      source: src.kind,
      ...(src.note ? { source_note: src.note } : {}),
      blog,
      channel: src.name,
      provider: o.provider.id,
      model: o.provider.model,
      demo: o.provider.demo,
      posts_read: posts.length,
      excluded,
      vacancy_posts: vacancyPosts,
      vacancies: jobs.length,
      open: count("open"),
      closed: count("closed"),
      stale: count("stale"),
      google_ready: jobs.filter((j) => googleGaps(j).length === 0).length,
      model_errors: modelErrors,
      model_warnings: jobs.reduce((n, j) => n + j.warnings.length, 0),
      files: files.length,
      site: o.outDir,
      site_written: !keepOld,
    },
  }
}
