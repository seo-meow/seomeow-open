/**
 * The audio2text service: finds the posts with a recording through the public API and the blog CDN,
 * transcribes each recording once with the chosen engine, and writes what the blog would show.
 *
 * Rules (the manifest's settings):
 *   - off: nothing is fetched, downloaded or transcribed (ExtensionOffError, exit 3); the output
 *     folder is removed, the settings and the stored transcripts are kept
 *   - only the kinds in `media_kinds`; a recording longer than `max_duration_minutes` is never sent
 *   - posts created before the extension was first turned on are the archive: only with
 *     `transcribe_archive` (or named with --slug), and with a paid remote engine only after --confirm.
 *     The boundary survives disable/enable, so posts published while it was off count as new
 *   - a stored transcript is reused while the file size is the same: re-enabling costs nothing
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { SeoMeowClient, SeoMeowError } from "@seomeow/sdk"

import { candidateNumbers, download, type Exec, inspect, MediaError, type Probe, probe } from "./media.js"
import { previewPage, resourceJson, snippet } from "./render.js"
import type { Installation } from "./state.js"
import type { TranscriptRecord, TranscriptStore } from "./store.js"
import type { SttProvider } from "./stt.js"

export class ExtensionOffError extends Error {
  constructor() {
    super("audio2text is off (the default). Turn it on with: npm run enable")
  }
}
export class BlogError extends Error {}
export class ConfirmationNeeded extends Error {
  constructor(
    message: string,
    readonly summary: { recordings: number; bytes: number; engine: string },
  ) {
    super(message)
  }
}

export interface FoundMedia {
  slug: string
  postId: string
  title: string
  createdAt: string
  postUrl: string
  number: number
  family: Probe["family"]
  contentType: string
  size: number | null
  archive: boolean
  stored: boolean
}

export interface ScanReport {
  blog: string
  postsChecked: number
  media: FoundMedia[]
  errors: { slug: string; message: string }[]
  /** Message numbers the CDN did not serve (a 5xx: on 2026-12-01 the CDN answered 504 for messages with no file). */
  unavailable: { slug: string; number: number; message: string }[]
}

export interface Item {
  slug: string
  number: number
  kind?: string
  durationSec?: number
  reason?: string
  message?: string
}

export interface RunReport {
  blog: string
  engine: string
  demo: boolean
  postsChecked: number
  /** Message numbers the CDN did not serve (5xx), see ScanReport.unavailable. */
  cdnUnavailable: number
  transcribed: Item[]
  kept: Item[]
  skipped: Item[]
  failed: Item[]
  minutesTranscribed: number
  output: string
}

export interface ServiceOptions {
  blog: string
  installation: Installation
  store: TranscriptStore
  outDir: string
  provider: () => SttProvider
  fetch: typeof fetch
  exec?: Exec
  ffprobe?: string
  /** Largest file downloaded, bytes. */
  maxBytes?: number
  /** Minutes of audio sent to the engine in one run. */
  maxMinutesPerRun?: number
  /** Longest download of one file, ms. */
  downloadTimeoutMs?: number
  now?: () => Date
}

const titleOf = (p: { title?: string; description?: string; slug: string }) =>
  (p.title ?? p.description ?? p.slug).split("\n")[0]!.trim().slice(0, 160) || p.slug

export class Audio2Text {
  readonly client: SeoMeowClient
  readonly host: string
  private readonly maxBytes: number
  private readonly maxMinutes: number

  constructor(private readonly o: ServiceOptions) {
    this.client = new SeoMeowClient({ channel: o.blog, fetch: o.fetch })
    this.host = new URL(this.client.baseUrl).host
    this.maxBytes = o.maxBytes ?? 100 * 1024 * 1024
    this.maxMinutes = o.maxMinutesPerRun ?? 60
  }

  get siteDir(): string {
    return join(this.o.outDir, this.host.replace(":", "_"))
  }

  private requireOn(): void {
    if (!this.o.installation.enabled) throw new ExtensionOffError()
  }

  private async api<T>(what: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (e) {
      if (e instanceof SeoMeowError) throw new BlogError(`${what}: ${e.message}`)
      throw new BlogError(`${what}: ${(e as Error).message}`)
    }
  }

  /** Posts with a recording among the latest `limit` posts (or the named ones). No download. */
  async scan(opts: { limit?: number; slugs?: string[] } = {}): Promise<ScanReport> {
    this.requireOn()
    const limit = opts.limit ?? 30
    let slugs: string[]
    if (opts.slugs?.length) slugs = opts.slugs
    else {
      slugs = []
      for (let page = 0; slugs.length < limit; page++) {
        const res = await this.api("post list", () => this.client.listPosts({ page, size: Math.min(50, limit) }))
        slugs.push(...res.posts.map((p) => p.slug))
        if (res.nextPage == null || !res.posts.length) break
      }
      slugs = slugs.slice(0, limit)
    }
    const enabledAt = Date.parse(this.o.installation.enabledAt ?? "1970-01-01T00:00:00Z")
    const media: FoundMedia[] = []
    const errors: ScanReport["errors"] = []
    const unavailable: ScanReport["unavailable"] = []
    for (const slug of slugs) {
      try {
        const res = await this.api(`resources of ${slug}`, () => this.client.getPostResources(slug))
        const ids = res.resources.filter((r) => r.type === "ImageResource").map((r) => r.id)
        let post: { id: string; createdAt: string; title: string } | null = null
        for (const n of candidateNumbers(slug, ids)) {
          let p: Probe | null
          try {
            p = await probe(this.o.fetch, this.client.baseUrl, n)
          } catch (e) {
            if (!(e instanceof MediaError) || e.reason !== "cdn_error") throw e
            unavailable.push({ slug, number: n, message: e.message })
            continue
          }
          if (!p) continue
          if (!post) {
            const d = await this.api(`post ${slug}`, () => this.client.getPost(slug))
            post = { id: d.id, createdAt: d.createdAt, title: titleOf(d) }
          }
          media.push({
            slug,
            postId: post.id,
            title: post.title,
            createdAt: post.createdAt,
            postUrl: this.client.postUrl(slug),
            number: n,
            family: p.family,
            contentType: p.contentType,
            size: p.size,
            archive: Date.parse(post.createdAt) < enabledAt,
            stored: !!this.o.store.get(this.host, n),
          })
        }
      } catch (e) {
        errors.push({ slug, message: (e as Error).message })
      }
    }
    return { blog: this.client.baseUrl, postsChecked: slugs.length, media, errors, unavailable }
  }

  async transcribe(opts: { limit?: number; slugs?: string[]; force?: boolean; confirm?: boolean } = {}): Promise<RunReport> {
    this.requireOn()
    const settings = this.o.installation.settings()
    const provider = this.o.provider()
    const kinds = new Set<string>(settings.media_kinds)
    const scan = await this.scan(opts)
    const explicit = new Set(opts.slugs ?? [])
    const report: RunReport = {
      blog: scan.blog,
      engine: `${provider.id} (${provider.model})`,
      demo: provider.demo,
      postsChecked: scan.postsChecked,
      cdnUnavailable: scan.unavailable.length,
      transcribed: [],
      kept: [],
      skipped: [],
      failed: scan.errors.map((e) => ({ slug: e.slug, number: 0, reason: "blog_error", message: e.message })),
      minutesTranscribed: 0,
      output: this.siteDir,
    }
    const todo: FoundMedia[] = []
    for (const m of scan.media) {
      const base = { slug: m.slug, number: m.number }
      const stored = this.o.store.get(this.host, m.number)
      if (stored && !opts.force && (m.size === null || stored.size === m.size)) {
        report.kept.push({ ...base, kind: stored.kind, durationSec: stored.durationSec })
        continue
      }
      const wanted = m.family === "video" ? kinds.has("video") || kinds.has("video_note") : kinds.has(m.family)
      if (!wanted) report.skipped.push({ ...base, reason: "kind_not_selected", message: `${m.family} is not in media_kinds` })
      else if (m.archive && !explicit.has(m.slug) && !settings.transcribe_archive)
        report.skipped.push({ ...base, reason: "archive_off", message: "published before the extension was turned on; set transcribe_archive true or name it with --slug" })
      else if (m.size !== null && m.size > this.maxBytes) report.skipped.push({ ...base, reason: "too_large", message: `${m.size} bytes, limit ${this.maxBytes}` })
      else todo.push(m)
    }
    const archiveTodo = todo.filter((m) => m.archive)
    if (archiveTodo.length && !provider.local && !opts.confirm) {
      const bytes = archiveTodo.reduce((s, m) => s + (m.size ?? 0), 0)
      throw new ConfirmationNeeded(
        `${archiveTodo.length} recording(s) from the archive would go to ${provider.id} (${provider.model}), a paid remote engine. Repeat with --confirm to send them.`,
        { recordings: archiveTodo.length, bytes, engine: `${provider.id} (${provider.model})` },
      )
    }
    let minutes = 0
    for (const m of todo) {
      const base = { slug: m.slug, number: m.number }
      try {
        let bytes: Uint8Array
        try {
          bytes = await download(this.o.fetch, `${this.client.baseUrl}/cdn/m/${m.number}`, this.maxBytes, this.o.downloadTimeoutMs)
        } catch (e) {
          // e.g. undici "terminated": the CDN closed the connection mid-file (seen on a 2026-12-01 run)
          throw e instanceof MediaError ? e : new MediaError(`download of /cdn/m/${m.number} failed: ${(e as Error).message}`, "download_failed")
        }
        const facts = await inspect(bytes, { number: m.number, url: "", contentType: m.contentType, size: m.size, family: m.family }, this.o.exec, this.o.ffprobe)
        if (!kinds.has(facts.kind)) {
          report.skipped.push({ ...base, kind: facts.kind, reason: "kind_not_selected", message: `${facts.kind} is not in media_kinds` })
          continue
        }
        if (facts.durationSec === null) {
          report.skipped.push({ ...base, kind: facts.kind, reason: "no_duration", message: "the length could not be read (install ffmpeg for formats other than OGG and MP4)" })
          continue
        }
        if (facts.durationSec > settings.max_duration_minutes * 60) {
          report.skipped.push({ ...base, kind: facts.kind, durationSec: facts.durationSec, reason: "too_long", message: `longer than max_duration_minutes (${settings.max_duration_minutes})` })
          continue
        }
        if (minutes + facts.durationSec / 60 > this.maxMinutes) {
          report.skipped.push({ ...base, kind: facts.kind, durationSec: facts.durationSec, reason: "run_limit", message: `over ${this.maxMinutes} minutes in this run (SEOMEOW_AUDIO2TEXT_MAX_MINUTES_PER_RUN)` })
          continue
        }
        const t = await provider.transcribe({ bytes, contentType: m.contentType, kind: facts.kind, durationSec: facts.durationSec, number: m.number })
        minutes += facts.durationSec / 60
        const rec: TranscriptRecord = {
          number: m.number,
          slug: m.slug,
          postId: m.postId,
          postUrl: m.postUrl,
          title: m.title,
          createdAt: m.createdAt,
          kind: facts.kind,
          contentType: m.contentType,
          size: bytes.byteLength,
          durationSec: Math.round(facts.durationSec * 10) / 10,
          mediaUrl: `${this.client.baseUrl}/cdn/m/${m.number}`,
          ...(m.family === "video" ? { thumbnailUrl: `${this.client.baseUrl}/cdn/m/${m.number}/p.jpg` } : {}),
          ...(t.language ? { language: t.language } : {}),
          provider: provider.id,
          model: provider.model,
          demo: provider.demo,
          text: t.text.slice(0, 100_000),
          segments: t.segments,
          transcribedAt: (this.o.now ?? (() => new Date()))().toISOString(),
          // the owner's "hide" survives a re-transcription
          ...(this.o.store.get(this.host, m.number)?.hidden ? { hidden: true } : {}),
        }
        this.o.store.put(this.host, rec)
        report.transcribed.push({ ...base, kind: facts.kind, durationSec: rec.durationSec })
      } catch (e) {
        report.failed.push({ ...base, reason: e instanceof MediaError ? e.reason : "engine_error", message: (e as Error).message })
      }
    }
    report.minutesTranscribed = Math.round(minutes * 100) / 100
    let channelName = this.host
    try {
      channelName = (await this.client.getChannel()).name || this.host
    } catch {
      /* the preview falls back to the host */
    }
    this.build(channelName, provider)
    mkdirSync(this.siteDir, { recursive: true })
    writeFileSync(join(this.siteDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
    return report
  }

  /** What the blog would show, from stored transcripts only (no request, no engine). Off: removed. */
  build(channelName = this.host, provider?: Pick<SttProvider, "id" | "model">): string[] {
    if (!this.o.installation.enabled) {
      rmSync(this.siteDir, { recursive: true, force: true })
      return []
    }
    const display = this.o.installation.settings().display
    const recs = this.o.store.list(this.host)
    const bySlug = new Map<string, TranscriptRecord[]>()
    for (const r of recs) bySlug.set(r.slug, [...(bySlug.get(r.slug) ?? []), r])
    rmSync(join(this.siteDir, "blocks"), { recursive: true, force: true })
    rmSync(join(this.siteDir, "resources"), { recursive: true, force: true })
    mkdirSync(join(this.siteDir, "blocks"), { recursive: true })
    mkdirSync(join(this.siteDir, "resources"), { recursive: true })
    const files: string[] = []
    const posts: Parameters<typeof previewPage>[0]["posts"] = []
    for (const [slug, list] of bySlug) {
      const first = list[0]!
      posts.push({ slug, title: first.title, postUrl: first.postUrl, createdAt: first.createdAt, recs: list })
      if (list.every((r) => r.hidden)) continue
      const safe = slug.replace(/[^a-z0-9-]/gi, "_")
      writeFileSync(join(this.siteDir, "blocks", `${safe}.html`), snippet(list, display))
      writeFileSync(join(this.siteDir, "resources", `${safe}.json`), `${JSON.stringify(resourceJson(list), null, 2)}\n`)
      files.push(`blocks/${safe}.html`, `resources/${safe}.json`)
    }
    const engines = [...new Set(recs.map((r) => `${r.provider} (${r.model})`))]
    const engine = engines.length ? engines.join(", ") : provider ? `${provider.id} (${provider.model})` : "none yet"
    writeFileSync(join(this.siteDir, "index.html"), previewPage({ blog: this.client.baseUrl, channelName, posts, display, provider: engine }))
    files.push("index.html")
    return files
  }
}
