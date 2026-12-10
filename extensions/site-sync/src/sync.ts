/**
 * The delivery service: polls a channel's public API for new and edited posts and sends each full
 * post to the owner's site as a signed `post.changed` webhook.
 *
 * Only public surfaces: GET /api/v1/posts (the list, newest first, with lastModifiedAt) and
 * GET /api/v1/posts/{slug} (the full post) on the blog host, through @seomeow/sdk.
 *
 * - New post (slug not in the cursor) -> `created`. Changed lastModifiedAt and a changed body ->
 *   `edited`. lastModifiedAt changed but the body is the same -> nothing is sent.
 * - `--full` walks every page; a delivered slug no longer listed -> `unpublished`.
 * - A failed delivery leaves the cursor as it was, so the next poll tries again with the same
 *   event id (the site skips what it already has).
 * - A slug that is not safe as a file name on the site (`.`, `..`, a path; see slug.ts) is never
 *   sent: it is reported as failed. The blog host comes from `--blog`, so its answers are not trusted.
 * - Off: nothing is fetched and nothing is sent.
 */
import { createHash } from "node:crypto"

import { contentToText, createClient, type PostDetails, type PostItem, postUrl, SeoMeowError } from "@seomeow/sdk"

import { deliver, type DeliverOptions } from "./deliver.js"
import { contentToHtml } from "./html.js"
import type { DeliveryLog } from "./log.js"
import type { Lookup } from "./net.js"
import { sitePostUrl } from "./settings.js"
import { isSafeSlug } from "./slug.js"
import type { Installation } from "./state.js"
import type { PostChangedEvent, SiteSyncSettings, SyncAction, SyncedPost } from "./types.js"

export class ExtensionOffError extends Error {
  constructor() {
    super("the site-sync extension is off: run `npm run enable` first (settings, secret and delivered posts are kept while it is off)")
  }
}
export class ConfigError extends Error {}
export class BlogError extends Error {}

export function toSyncedPost(post: PostDetails, blogUrl: string, settings: SiteSyncSettings): SyncedPost {
  const abs = (p: string | null | undefined) => (p ? new URL(p, blogUrl).toString() : null)
  return {
    id: post.id,
    slug: post.slug,
    title: post.title ?? "",
    description: post.description ?? "",
    html: contentToHtml(post.content, blogUrl),
    text: contentToText(post.content),
    content: post.content,
    tags: (post.tags ?? []).map((t) => t.displayName).filter(Boolean),
    created_at: post.createdAt,
    last_modified_at: post.lastModifiedAt ?? post.createdAt,
    preview_image: abs(post.previewImage),
    read_time_minutes: post.readTime,
    seomeow_url: postUrl(blogUrl, post.slug),
    site_url: sitePostUrl(settings, post.slug),
  }
}

export function bodyHash(p: SyncedPost): string {
  return createHash("sha256").update(JSON.stringify([p.title, p.description, p.content, p.tags, p.preview_image])).digest("hex")
}

/**
 * Same body -> same id, on every attempt and every rerun: channel, post, action, the post version
 * (body hash) and publish_mode (a draft and a published copy of the same version are different
 * events for the site).
 */
export function eventId(channelId: string, postId: string, action: SyncAction, version: string, publishMode = "publish"): string {
  return `evt_${createHash("sha256").update(`${channelId}:${postId}:${action}:${version}:${publishMode}`).digest("hex").slice(0, 32)}`
}

export interface SyncOptions {
  blog: string
  installation: Installation
  log: DeliveryLog
  fetch?: typeof fetch
  lookup?: Lookup
  backoffMs?: number[]
  send?: DeliverOptions["send"]
  sleep?: DeliverOptions["sleep"]
  now?: () => number
  /** Called with each event before it is sent (the demo saves one as a sample). */
  onEvent?: (event: PostChangedEvent) => void
}

export interface SyncReport {
  blog: string
  target: string | null
  delivery: string
  checked: number
  created: string[]
  edited: string[]
  unpublished: string[]
  unchanged: number
  failed: { slug: string; error: string }[]
  skipped?: string
}

export class SiteSync {
  readonly blogUrl: string
  private readonly client: ReturnType<typeof createClient>

  constructor(private readonly opts: SyncOptions) {
    this.client = createClient({ channel: opts.blog, ...(opts.fetch ? { fetch: opts.fetch } : {}) })
    this.blogUrl = this.client.baseUrl
  }

  private async list(limit: number, full: boolean): Promise<PostItem[]> {
    try {
      if (!full) return (await this.client.listPosts({ size: Math.min(Math.max(limit, 1), 50) })).posts
      const all: PostItem[] = []
      let page: number | null | undefined = 0
      while (page !== null && page !== undefined && all.length < 10_000) {
        const res = await this.client.listPosts({ page, size: 50 })
        all.push(...res.posts)
        page = res.nextPage
      }
      return all
    } catch (e) {
      const status = e instanceof SeoMeowError ? e.status : undefined
      const hint = status === 402 ? " (the channel's blog is not paid: the public API answers 402)" : ""
      throw new BlogError(`the blog's public API failed: ${(e as Error).message}${hint}`)
    }
  }

  async sync(options: { limit?: number; full?: boolean; transform?: (p: PostDetails) => PostDetails } = {}): Promise<SyncReport> {
    const { installation, log } = this.opts
    if (!installation.isEnabled()) throw new ExtensionOffError()
    const settings = installation.settings()
    const report: SyncReport = { blog: this.blogUrl, target: null, delivery: settings.delivery, checked: 0, created: [], edited: [], unpublished: [], unchanged: 0, failed: [] }
    if (settings.delivery === "api_pull" || settings.delivery === "rss_pull") {
      report.skipped = `delivery is ${settings.delivery}: the site pulls posts itself, nothing is sent`
      return report
    }
    if (!settings.webhook_url) {
      const ignored = installation.ignoredSettings().webhook_url
      if (ignored) throw new ConfigError(`webhook_url ${ignored}. Run with SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 for a local receiver, or set an https address`)
      throw new ConfigError("webhook_url is not set: npm run cli -- set webhook_url https://example.com/api/seomeow")
    }
    const secret = installation.secret()
    if (!secret) throw new ConfigError("no signing secret: run `npm run enable` once, or set SEOMEOW_SITE_SYNC_SECRET")
    report.target = new URL(settings.webhook_url).origin

    const deliverOpts = {
      target: settings.webhook_url,
      secret,
      allowLocal: installation.options.allowLocal,
      log: (e: Parameters<DeliveryLog["append"]>[0]) => log.append(e),
      ...(this.opts.backoffMs ? { backoffMs: this.opts.backoffMs } : {}),
      ...(this.opts.lookup ? { lookup: this.opts.lookup } : {}),
      ...(this.opts.send ? { send: this.opts.send } : {}),
      ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}),
      ...(this.opts.now ? { now: this.opts.now } : {}),
    }

    const items = await this.list(options.limit ?? 10, options.full ?? false)
    report.checked = items.length
    const cursor = installation.cursor()

    // Oldest first, so the site receives posts in the order they were written.
    for (const item of [...items].reverse()) {
      if (!isSafeSlug(item.slug)) {
        report.failed.push({ slug: String(item.slug), error: "unsafe slug from the blog API (not a plain file name), not sent" })
        continue
      }
      const prev = cursor[item.slug]
      if (prev && prev.lastModifiedAt === item.lastModifiedAt && !options.transform) {
        report.unchanged++
        continue
      }
      let post: PostDetails
      try {
        post = await this.client.getPost(item.slug)
        if (options.transform) post = options.transform(post)
        if (post.slug !== item.slug) throw new Error(`the post answered with slug ${JSON.stringify(post.slug)}, expected ${JSON.stringify(item.slug)}`)
      } catch (e) {
        report.failed.push({ slug: item.slug, error: `get post: ${(e as Error).message}` })
        continue
      }
      const synced = toSyncedPost(post, this.blogUrl, settings)
      const hash = bodyHash(synced)
      if (prev && prev.hash === hash) {
        installation.record(item.slug, { ...prev, lastModifiedAt: item.lastModifiedAt })
        report.unchanged++
        continue
      }
      const action: SyncAction = prev ? "edited" : "created"
      const event = this.event(post.channelId, action, synced.id, synced.slug, hash, synced.last_modified_at, settings, synced)
      this.opts.onEvent?.(event)
      const res = await deliver(event, deliverOpts)
      if (!res.ok) {
        report.failed.push({ slug: item.slug, error: res.error ?? "delivery failed" })
        continue
      }
      installation.record(item.slug, {
        postId: synced.id,
        channelId: post.channelId,
        lastModifiedAt: item.lastModifiedAt,
        hash,
        eventId: event.id,
        deliveredAt: new Date((this.opts.now ?? Date.now)()).toISOString(),
        ...(res.siteUrl ?? prev?.siteUrl ? { siteUrl: res.siteUrl ?? prev?.siteUrl } : {}),
      })
      report[action === "created" ? "created" : "edited"].push(item.slug)
    }

    if (options.full) {
      const listed = new Set(items.map((i) => i.slug))
      for (const [slug, entry] of Object.entries(cursor)) {
        if (listed.has(slug)) continue
        if (!isSafeSlug(slug)) {
          report.failed.push({ slug, error: "unsafe slug in the delivered list (not a plain file name), not sent" })
          continue
        }
        const event = this.event(entry.channelId ?? "", "unpublished", entry.postId, slug, entry.hash, entry.lastModifiedAt, settings)
        const res = await deliver(event, deliverOpts)
        if (res.ok) {
          installation.record(slug, null)
          report.unpublished.push(slug)
        } else report.failed.push({ slug, error: res.error ?? "delivery failed" })
      }
    }
    return report
  }

  private event(
    channelId: string,
    action: SyncAction,
    postId: string,
    slug: string,
    version: string,
    at: string,
    settings: SiteSyncSettings,
    post?: SyncedPost,
  ): PostChangedEvent {
    return {
      id: eventId(channelId || this.blogUrl, postId, action, version, settings.publish_mode),
      type: "post.changed",
      schema_version: 1,
      created_at: at,
      channel_id: channelId,
      data: { action, publish_mode: settings.publish_mode, blog_url: this.blogUrl, slug, post_id: postId, ...(post ? { post } : {}) },
    }
  }
}
