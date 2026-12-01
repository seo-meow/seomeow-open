/**
 * The translate service: reads posts through the public API (@seomeow/sdk), translates the ones
 * the settings ask for into each language, keeps the translations, and writes the static pages.
 *
 * Off: nothing is fetched, nothing is sent to a model, and the generated pages are removed (no
 * trace); settings and translations stay, so turning it on again shows the same pages without a
 * single model call. Money guards: a per-run character budget, thin posts skipped, the archive only
 * after an explicit confirmation (`translate_history` + `sync --confirm`).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { type ChannelInfo, createClient, type PostDetails, type PostItem, SeoMeowClient } from "@seomeow/sdk"

import { detectLanguage } from "./langs.js"
import { ConfigError, type Provider, ProviderError } from "./providers.js"
import { writeSite } from "./site.js"
import type { Installation, TranslateSettings } from "./state.js"
import { isSafeSlug, sourceHash, translatableChars, translatePost, type TranslatedPost, type TranslationStore } from "./translate.js"

export class ExtensionOffError extends Error {
  constructor() {
    super("the translate extension is off: npm run enable")
  }
}
export class BlogError extends Error {}
export class ConfirmationNeeded extends Error {}

export interface ServiceOptions {
  blog: string
  installation: Installation
  store: TranslationStore
  siteDir: string
  provider: Provider
  fetch?: typeof fetch
  /** Where translated pages live; default: the blog itself (https://<channel>.seomeow.com). */
  publicBase?: string
  /** Characters sent to the model per run, all languages together. Default 60000. */
  maxChars?: number
  /** Posts with less translatable text are skipped (thin content). Default 200. */
  minChars?: number
}

export interface RunReport {
  blog: string
  provider: string
  model: string
  demo: boolean
  source_language: string
  source_language_guessed: boolean
  languages: string[]
  translated: { slug: string; lang: string; chars: number; warnings: string[] }[]
  kept: { slug: string; lang: string }[]
  skipped: { slug: string; reason: string }[]
  failed: { slug: string; lang?: string; error: string }[]
  budget_reached: boolean
  chars_sent: number
  site_files: number
}

export interface Estimate {
  posts: number
  languages: string[]
  source_language: string
  chars_per_language: number
  chars_total: number
  already_translated: number
  thin_skipped: number
}

export class Translator {
  readonly client: SeoMeowClient
  private channelInfo?: ChannelInfo

  constructor(private readonly o: ServiceOptions) {
    this.client = createClient({ channel: o.blog, fetch: o.fetch })
  }

  private requireOn(): TranslateSettings {
    if (!this.o.installation.enabled) throw new ExtensionOffError()
    return this.o.installation.settings()
  }

  private async api<T>(what: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (e) {
      throw new BlogError(`${what}: ${(e as Error).message}`)
    }
  }

  async channel(): Promise<ChannelInfo> {
    if (!this.channelInfo) {
      this.channelInfo = await this.api("channel", () => this.client.getChannel())
      mkdirSync(this.o.store.dir, { recursive: true })
      writeFileSync(join(this.o.store.dir, "channel.json"), `${JSON.stringify({ name: this.channelInfo.name, baseLink: this.channelInfo.baseLink }, null, 2)}\n`)
    }
    return this.channelInfo
  }

  async listPosts(limit: number): Promise<PostItem[]> {
    const out: PostItem[] = []
    for (let page = 0; out.length < limit; page++) {
      const res = await this.api("posts", () => this.client.listPosts({ page, size: Math.min(50, limit) }))
      out.push(...res.posts)
      if (res.posts.length === 0 || res.nextPage === null || res.nextPage === undefined) break
    }
    return out.slice(0, limit)
  }

  private async sourceLanguage(s: TranslateSettings, sample: PostDetails[]): Promise<{ code: string; guessed: boolean }> {
    if (s.source_language !== "auto") return { code: s.source_language, guessed: false }
    const texts = sample.map((p) => `${p.title ?? ""} ${p.description ?? ""}`)
    if (texts.join("").trim() === "") return { code: "ru", guessed: true }
    return { code: detectLanguage(texts).code, guessed: true }
  }

  private minChars(): number {
    return this.o.minChars ?? 200
  }

  /** How much a translation of these posts would send to the model. Reads posts, calls no model. */
  async estimate(limit: number): Promise<Estimate> {
    const s = this.requireOn()
    const items = await this.listPosts(limit)
    const posts = await Promise.all(items.filter((i) => isSafeSlug(i.slug)).map((i) => this.api(`post ${i.slug}`, () => this.client.getPost(i.slug))))
    const src = await this.sourceLanguage(s, posts)
    const langs = s.languages.filter((l) => l !== src.code)
    let chars = 0
    let thin = 0
    let done = 0
    for (const p of posts) {
      const n = translatableChars(p)
      if (n < this.minChars()) {
        thin++
        continue
      }
      chars += n
      const hash = sourceHash(p, s.mode, s.glossary)
      done += langs.filter((l) => this.o.store.get(l, p.slug)?.source_hash === hash).length
    }
    return { posts: posts.length, languages: langs, source_language: src.code, chars_per_language: chars, chars_total: chars * langs.length, already_translated: done, thin_skipped: thin }
  }

  /** Translates the given posts (by slug) or the latest `limit` posts into every language turned on. */
  async translate(opts: { slugs?: string[]; limit?: number; force?: boolean; createdAfter?: string } = {}): Promise<RunReport> {
    const s = this.requireOn()
    const provider = this.o.provider
    const items: { slug: string }[] = opts.slugs?.length ? opts.slugs.map((slug) => ({ slug })) : await this.listPosts(opts.limit ?? 3)
    const report: RunReport = {
      blog: this.client.baseUrl,
      provider: provider.id,
      model: provider.model,
      demo: provider.demo,
      source_language: "",
      source_language_guessed: false,
      languages: [],
      translated: [],
      kept: [],
      skipped: [],
      failed: [],
      budget_reached: false,
      chars_sent: 0,
      site_files: 0,
    }
    await this.channel()
    const posts: PostDetails[] = []
    for (const it of items) {
      if (!isSafeSlug(it.slug)) {
        report.skipped.push({ slug: String(it.slug), reason: "unsafe slug refused" })
        continue
      }
      try {
        posts.push(await this.api(`post ${it.slug}`, () => this.client.getPost(it.slug)))
      } catch (e) {
        report.failed.push({ slug: it.slug, error: (e as Error).message })
      }
    }
    const src = await this.sourceLanguage(s, posts)
    report.source_language = src.code
    report.source_language_guessed = src.guessed
    report.languages = s.languages.filter((l) => l !== src.code)
    if (report.languages.length < s.languages.length) report.skipped.push({ slug: "*", reason: `${src.code} is the channel's own language: not translated into itself` })
    const budget = this.o.maxChars ?? 60_000
    for (const post of posts) {
      if (opts.createdAfter && post.createdAt < opts.createdAfter) {
        report.skipped.push({ slug: post.slug, reason: "published before the extension was turned on (archive: translate_history + sync --confirm)" })
        continue
      }
      const chars = translatableChars(post)
      if (chars < this.minChars()) {
        report.skipped.push({ slug: post.slug, reason: `thin post: ${chars} characters, fewer than ${this.minChars()}` })
        continue
      }
      const hash = sourceHash(post, s.mode, s.glossary)
      for (const lang of report.languages) {
        const cached = this.o.store.get(lang, post.slug)
        // A real translation is never replaced by a demo one; a demo one is replaced by a real one.
        if (!opts.force && cached && cached.source_hash === hash && (!cached.demo || provider.demo)) {
          report.kept.push({ slug: post.slug, lang })
          continue
        }
        if (report.chars_sent + chars > budget) {
          report.budget_reached = true
          report.skipped.push({ slug: post.slug, reason: `budget: ${budget} characters per run reached (SEOMEOW_TRANSLATE_MAX_CHARS)` })
          continue
        }
        try {
          const t = await translatePost(post, { source: src.code, target: lang, mode: s.mode, glossary: s.glossary, provider })
          this.o.store.put(t)
          report.chars_sent += t.chars
          report.translated.push({ slug: post.slug, lang, chars: t.chars, warnings: t.warnings })
        } catch (e) {
          if (e instanceof ConfigError) throw e
          report.failed.push({ slug: post.slug, lang, error: e instanceof ProviderError ? e.message : `unexpected: ${(e as Error).message}` })
        }
      }
    }
    report.site_files = (await this.build()).length
    return report
  }

  /**
   * What the settings ask for: new posts (created after the extension was turned on) when
   * `auto_translate_new`, and the archive when `translate_history` - only with `confirm` after the
   * owner has seen the estimate.
   */
  async sync(opts: { confirm?: boolean; archiveLimit?: number } = {}): Promise<{ new_posts?: RunReport; archive?: RunReport; estimate?: Estimate }> {
    const s = this.requireOn()
    const out: { new_posts?: RunReport; archive?: RunReport; estimate?: Estimate } = {}
    if (s.translate_history) {
      const first = await this.api("posts", () => this.client.listPosts({ size: 1 }))
      const limit = opts.archiveLimit ?? first.totalPosts
      if (!opts.confirm) {
        out.estimate = await this.estimate(limit)
        throw Object.assign(new ConfirmationNeeded(`the archive (${out.estimate.posts} posts, about ${out.estimate.chars_total} characters into ${out.estimate.languages.join(", ")}) is translated only after a confirmation: run sync --confirm`), { estimate: out.estimate })
      }
      out.archive = await this.translate({ limit })
    } else if (s.auto_translate_new) {
      out.new_posts = await this.translate({ limit: 20, createdAfter: this.o.installation.enabledAt })
    }
    return out
  }

  /** Writes the pages from stored translations; off -> removes them. Calls no model. */
  async build(): Promise<string[]> {
    if (!this.o.installation.enabled) {
      rmSync(this.o.siteDir, { recursive: true, force: true })
      return []
    }
    const s = this.o.installation.settings()
    let ch: { name: string; baseLink: string }
    try {
      ch = JSON.parse(readFileSync(join(this.o.store.dir, "channel.json"), "utf8")) as { name: string; baseLink: string }
    } catch {
      ch = await this.channel()
    }
    const byLang: Record<string, TranslatedPost[]> = {}
    let sourceLang = s.source_language
    for (const lang of s.languages) {
      const list = this.o.store.list(lang).filter((t) => t.source_lang !== lang)
      if (list.length === 0) continue
      byLang[lang] = list
      if (sourceLang === "auto") sourceLang = list[0]!.source_lang
    }
    if (sourceLang === "auto") sourceLang = "ru"
    delete byLang[sourceLang]
    return writeSite(this.o.siteDir, { channelName: ch.name, blogBase: ch.baseLink, publicBase: this.o.publicBase ?? ch.baseLink, sourceLang, byLang })
  }
}
