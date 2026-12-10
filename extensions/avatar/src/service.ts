/**
 * The avatar service: saves the channel's posts once (`index`), answers questions over them
 * (`ask`), and builds the self-analysis report (`report`). Everything stays on the machine that
 * runs it: the posts in .data/<channel>/corpus.json (mode 0600), the report in out/<channel>/.
 * Nothing is published and nothing is sent anywhere except the model provider the owner set up.
 *
 * Off: nothing is fetched, answered or built (ExtensionOffError); the settings and the saved posts
 * stay, so turning it back on works at once with the same settings.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { createClient, type GetWithBody } from "@seomeow/sdk"

import { ask, type AskResult, indexFor } from "./answer.js"
import { collectCorpus, type Corpus } from "./corpus.js"
import type { Provider } from "./providers.js"
import type { Bm25Index } from "./rank.js"
import { buildReport, renderHtml, renderMarkdown, type Report, type ReportKind } from "./report.js"
import { type AvatarSettings, type Installation, SettingsError } from "./state.js"
import { telegramViews } from "./views.js"

function writePrivate(path: string, text: string): void {
  writeFileSync(path, text, { mode: 0o600 })
  chmodSync(path, 0o600)
}

export class ExtensionOffError extends Error {
  constructor() {
    super("the avatar extension is off: npm run enable")
  }
}
export class BlogError extends Error {}
export class NotBuiltError extends Error {}

export interface ServiceOptions {
  blog: string
  installation: Installation
  provider: Provider
  /** Folder for this channel's saved posts. */
  dataDir: string
  /** Folder for this channel's reports. */
  outDir: string
  fetch?: typeof fetch
  getWithBody?: GetWithBody
  /** fetch for t.me (views); defaults to `fetch`. */
  telegramFetch?: typeof fetch
  maxPosts?: number
  maxPages?: number
  now?: () => Date
}

export interface ReportResult {
  report: Report
  files: { json: string; md: string; html: string }
}

export class AvatarService {
  private index?: { corpus: Corpus; bm25: Bm25Index }

  constructor(private readonly o: ServiceOptions) {}

  get corpusPath(): string {
    return join(this.o.dataDir, "corpus.json")
  }

  private settings(): AvatarSettings {
    if (!this.o.installation.enabled) throw new ExtensionOffError()
    const s = this.o.installation.settings()
    if (s.visibility !== "private") throw new NotBuiltError("visibility public_on_blog (answers for blog readers) is not built: it needs a team decision. Set it back: npm run cli -- set visibility private")
    return s
  }

  savedCorpus(): Corpus | null {
    if (!existsSync(this.corpusPath)) return null
    try {
      const c = JSON.parse(readFileSync(this.corpusPath, "utf8")) as Corpus
      return c.version === 1 && Array.isArray(c.posts) ? c : null
    } catch {
      return null
    }
  }

  /** Fetches every post through the public API and saves them. */
  async refresh(): Promise<Corpus> {
    this.settings()
    const client = createClient({ channel: this.o.blog, fetch: this.o.fetch, getWithBody: this.o.getWithBody })
    let corpus: Corpus
    try {
      corpus = await collectCorpus(client, { maxPosts: this.o.maxPosts, maxPages: this.o.maxPages, now: this.o.now })
    } catch (e) {
      throw new BlogError(`${this.o.blog}: ${(e as Error).message}`)
    }
    mkdirSync(this.o.dataDir, { recursive: true, mode: 0o700 })
    const tmp = `${this.corpusPath}.tmp`
    writeFileSync(tmp, `${JSON.stringify(corpus)}\n`, { mode: 0o600 })
    renameSync(tmp, this.corpusPath)
    this.index = undefined
    return corpus
  }

  /** The saved posts, fetched first if there are none. */
  async corpus(): Promise<Corpus> {
    this.settings()
    return this.savedCorpus() ?? (await this.refresh())
  }

  /** Deletes the saved posts (settings stay). */
  forget(): void {
    rmSync(this.corpusPath, { force: true })
    this.index = undefined
  }

  async ask(question: string, k = 8): Promise<AskResult> {
    const s = this.settings()
    if (!question.trim()) throw new SettingsError("the question is empty")
    if (question.length > 1000) throw new SettingsError("the question is longer than 1000 characters")
    const corpus = await this.corpus()
    if (!this.index || this.index.corpus !== corpus) this.index = { corpus, bm25: indexFor(corpus) }
    const result = await ask(corpus, question, this.o.provider, { k, persona: s.persona_strictness }, this.index.bm25)
    if (s.sources.includes("comments")) result.note = [result.note, "sources: comments are not used yet (comments are not stored); answers rely on posts only"].filter(Boolean).join("; ")
    return result
  }

  async report(opts: { views?: "none" | "telegram"; withModel?: boolean; kinds?: ReportKind[] } = {}): Promise<ReportResult> {
    const s = this.settings()
    const kinds = opts.kinds ?? s.analysis_reports
    if (kinds.length === 0) throw new SettingsError("analysis_reports is empty: nothing to build (npm run cli -- unset analysis_reports)")
    const corpus = await this.corpus()
    let views: { source: string; views: Map<number, number> } | undefined
    const warnings: string[] = []
    if (opts.views === "telegram" && kinds.some((k) => k === "resonance" || k === "ideas")) {
      if (!corpus.channel.telegram) warnings.push("the channel has no public Telegram username: no views")
      else {
        try {
          const oldest = corpus.posts.find((p) => p.tgId !== null)?.tgId ?? undefined
          const v = await telegramViews(corpus.channel.telegram, { fetch: this.o.telegramFetch ?? this.o.fetch, oldestId: oldest })
          views = { source: v.source, views: v.views }
          if (!v.complete) warnings.push(`views read from ${v.pages} pages of ${v.source}; older posts have none`)
        } catch (e) {
          warnings.push(`views not read: ${(e as Error).message}`)
        }
      }
    }
    const report = await buildReport(corpus, { kinds, views, provider: opts.withModel ? this.o.provider : undefined, now: this.o.now })
    report.notes.push(...warnings)
    mkdirSync(this.o.outDir, { recursive: true, mode: 0o700 })
    const files = { json: join(this.o.outDir, "report.json"), md: join(this.o.outDir, "report.md"), html: join(this.o.outDir, "report.html") }
    // Private like the saved posts: readable by the owner only (0600), also when a file existed before.
    writePrivate(files.json, `${JSON.stringify(report, null, 2)}\n`)
    writePrivate(files.md, renderMarkdown(report))
    writePrivate(files.html, renderHtml(report))
    return { report, files }
  }
}
