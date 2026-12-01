/**
 * The book service: selects posts through the public API, edits them (optional, off without a
 * model), lays them out in chapters, and writes the EPUB, the print HTML and, with a headless
 * Chromium, the PDFs. Everything lands in one folder per channel with a report.json.
 *
 * Off: nothing is fetched and nothing is built (ExtensionOffError); the settings and the books
 * already built stay. Money guard: editing with a real model needs an explicit confirmation that
 * names the characters it sends, and a per-run character limit.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { type ChannelInfo, type ContentNode, createClient, type GetWithBody, SeoMeowClient } from "@seomeow/sdk"

import { ImageFetcher, sniffImage } from "./assets.js"
import { assemble, detectLanguage } from "./book.js"
import { planChapters } from "./chapters.js"
import { COVER_H, COVER_W } from "./cover.js"
import { editableLeaves, type EditOutcome, editPost } from "./edit.js"
import { buildEpub } from "./epub.js"
import { htmlToPdf, pdfPages, printHtml, svgToPng } from "./print.js"
import type { Provider } from "./providers.js"
import { type Selection, selectPosts } from "./select.js"
import type { BookSettings, Installation } from "./state.js"
import { SettingsError } from "./state.js"
import { checkEpub, type CheckResult, type EpubcheckResult, runEpubcheck } from "./validate.js"

export class ExtensionOffError extends Error {
  constructor() {
    super("the book extension is off: npm run enable")
  }
}
export class BlogError extends Error {}
export class ConfirmationNeeded extends Error {
  constructor(
    message: string,
    readonly estimate: Estimate,
  ) {
    super(message)
  }
}

export interface ServiceOptions {
  blog: string
  installation: Installation
  provider: Provider
  outDir: string
  fetch?: typeof fetch
  getWithBody?: GetWithBody
  /** Headless Chromium for the PDFs and the PNG cover; null: HTML only. */
  chrome?: string | null
  epubcheckJar?: string
  maxPosts?: number
  /** Characters sent to the model per run. Default 60000. */
  maxChars?: number
  images?: boolean
  title?: string
  author?: string
  coverFile?: string
  now?: () => Date
}

export interface Estimate {
  blog: string
  posts: number
  chars: number
  pages_a5: number
  excluded: { ads: number; violation: number; forwarded: number | "not marked in the public API"; out_of_period: number; failed: number }
  via: Selection["via"]
  truncated: boolean
  editing: BookSettings["editing"]
  provider: string
  demo: boolean
  /** Characters a real model would receive for editing (0 for as_is or the mock). */
  edit_chars: number
  max_chars: number
}

export interface BuildReport extends Estimate {
  language: string
  structure: BookSettings["structure"]
  formats: BookSettings["formats"]
  plan: { method: string; warning?: string; chapters: { title: string; posts: number }[] }
  edits: Record<string, number>
  edit_notes: { slug: string; status: string; reason?: string }[]
  images: { in_book: number; skipped: { source: string; reason: string }[] }
  cover: "svg" | "png" | "upload"
  outputs: { file: string; bytes: number; pages?: number }[]
  epub_check?: CheckResult
  epubcheck?: EpubcheckResult
  not_done: string[]
}

export class BookService {
  readonly client: SeoMeowClient

  constructor(private readonly o: ServiceOptions) {
    this.client = createClient({ channel: o.blog, fetch: o.fetch, getWithBody: o.getWithBody, timeoutMs: 30_000 })
  }

  private requireOn(): BookSettings {
    if (!this.o.installation.enabled) throw new ExtensionOffError()
    const s = this.o.installation.settings()
    if (s.language !== "source") throw new SettingsError(`language "${s.language}": a book in another language needs the translate extension (next step); set language source`)
    if (s.cover === "upload" && !this.o.coverFile) throw new SettingsError("cover is upload: pass --cover-file <jpg or png>, or set cover auto")
    return s
  }

  private async channel(): Promise<ChannelInfo> {
    try {
      return await this.client.getChannel()
    } catch (e) {
      throw new BlogError(`${this.client.baseUrl}: ${(e as Error).message}`)
    }
  }

  private async select(s: BookSettings): Promise<Selection> {
    try {
      return await selectPosts(this.client, s.scope, { maxPosts: this.o.maxPosts })
    } catch (e) {
      throw new BlogError(`${this.client.baseUrl}: ${(e as Error).message}`)
    }
  }

  private estimateOf(s: BookSettings, sel: Selection): Estimate {
    const chars = sel.posts.reduce((n, p) => n + editableLeaves(p.content).reduce((m, l) => m + (l.text?.length ?? 0), 0), 0)
    const editChars = s.editing === "as_is" || this.o.provider.demo ? 0 : chars
    return {
      blog: this.client.baseUrl,
      posts: sel.posts.length,
      chars,
      pages_a5: Math.max(1, Math.ceil(chars / 2000)),
      excluded: {
        ads: sel.excluded.ads.length,
        violation: sel.excluded.violation.length,
        forwarded: sel.forward_mark_available ? sel.excluded.forwarded.length : "not marked in the public API",
        out_of_period: sel.excluded.out_of_period.length,
        failed: sel.excluded.failed.length,
      },
      via: sel.via,
      truncated: sel.truncated,
      editing: s.editing,
      provider: `${this.o.provider.id} (${this.o.provider.model})`,
      demo: this.o.provider.demo,
      edit_chars: editChars,
      max_chars: this.o.maxChars ?? 60_000,
    }
  }

  /** Selection and volume, no model call and no file written. */
  async estimate(): Promise<Estimate> {
    const s = this.requireOn()
    return this.estimateOf(s, await this.select(s))
  }

  async build(opts: { confirm?: boolean } = {}): Promise<BuildReport> {
    const s = this.requireOn()
    const channel = await this.channel()
    const sel = await this.select(s)
    if (!sel.posts.length) throw new BlogError("no posts match the settings (scope): nothing to put in a book")
    const est = this.estimateOf(s, sel)
    if (est.edit_chars > 0 && !opts.confirm)
      throw new ConfirmationNeeded(
        `editing "${s.editing}" sends about ${est.edit_chars} characters to ${est.provider} (limit per run ${est.max_chars}). Run again with --confirm, or set editing as_is`,
        est,
      )
    const lang = detectLanguage(sel.posts)
    const provider = this.o.provider
    const notes: string[] = []
    // Editing, on copies of the trees.
    const trees = new Map<string, ContentNode>()
    const edits = new Map<string, EditOutcome>()
    const budget = { left: this.o.maxChars ?? 60_000 }
    for (const p of sel.posts) {
      const tree = structuredClone(p.content)
      edits.set(p.slug, await editPost(tree, s.editing, provider, lang, budget))
      trees.set(p.slug, tree)
    }
    if (s.editing !== "as_is" && provider.demo)
      notes.push(lang === "ru" ? "Редактура: демо-режим без модели, убраны только лишние пробелы. Тексты постов - как в канале." : "Editing: demo mode without a model, only extra spaces removed. The post texts are as in the channel.")
    if (s.editing !== "as_is" && !provider.demo) notes.push(lang === "ru" ? `Редактура: модель ${provider.model}, режим ${s.editing === "light" ? "бережный" : "глубокий"}.` : `Editing: model ${provider.model}, ${s.editing} mode.`)
    const plan = await planChapters(sel.posts, s.structure, lang, provider)
    const images = new ImageFetcher({ blog: this.client.baseUrl, fetch: this.o.fetch ?? fetch })
    const book = await assemble({ channel, plan, trees, edits, language: lang, images: this.o.images === false ? null : images, title: this.o.title, author: this.o.author, now: (this.o.now ?? (() => new Date()))(), notes })
    const dir = this.o.outDir
    // The folder is replaced on every build; never wipe a folder this service did not write.
    if (existsSync(dir) && readdirSync(dir).length && !existsSync(join(dir, "report.json"))) throw new SettingsError(`${dir} is not empty and holds no report.json: pick another --out`)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(join(dir, "images"), { recursive: true })
    for (const img of [...book.images, ...(book.avatar ? [book.avatar] : [])]) writeFileSync(join(dir, img.href), img.data)
    writeFileSync(join(dir, "cover.svg"), book.coverSvg)
    const notDone: string[] = []
    let cover: BuildReport["cover"] = "svg"
    if (s.cover === "upload") {
      const data = readFileSync(this.o.coverFile!)
      const type = sniffImage(data)
      if (type !== "image/jpeg" && type !== "image/png") throw new SettingsError("--cover-file must be a JPEG or PNG (checked by its first bytes)")
      if (data.length > 10 * 1024 * 1024) throw new SettingsError("--cover-file is larger than 10 MB")
      book.coverRaster = { data, mediaType: type, ext: type === "image/png" ? "png" : "jpg" }
      cover = "upload"
    } else if (this.o.chrome) {
      try {
        const html = join(dir, "cover.html")
        writeFileSync(html, `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>html,body{margin:0;padding:0;overflow:hidden}svg{display:block}</style></head><body>${book.coverSvg.replace(/^<\?xml[^>]*\?>\s*/, "")}</body></html>`)
        svgToPng(this.o.chrome, html, join(dir, "cover.png"), COVER_W, COVER_H)
        rmSync(html, { force: true })
        book.coverRaster = { data: readFileSync(join(dir, "cover.png")), mediaType: "image/png", ext: "png" }
        cover = "png"
      } catch (e) {
        notDone.push(`PNG cover not rendered (${(e as Error).message}); the EPUB uses the SVG cover`)
      }
    } else notDone.push("PNG cover not rendered: no headless Chromium (SEOMEOW_BOOK_CHROME); the EPUB uses the SVG cover")
    const coverHref = book.coverRaster ? `cover.${book.coverRaster.ext}` : "cover.svg"
    if (book.coverRaster && cover === "upload") writeFileSync(join(dir, coverHref), book.coverRaster.data)
    const outputs: BuildReport["outputs"] = []
    const out = (file: string, pages?: number) => outputs.push({ file, bytes: statSync(join(dir, file)).size, ...(pages ? { pages } : {}) })
    let epubCheck: CheckResult | undefined
    let epubcheck: EpubcheckResult | undefined
    if (s.formats.includes("epub")) {
      const epub = buildEpub(book)
      writeFileSync(join(dir, "book.epub"), epub)
      epubCheck = checkEpub(epub)
      epubcheck = runEpubcheck(join(dir, "book.epub"), this.o.epubcheckJar)
      out("book.epub")
    }
    for (const variant of ["pdf", "print_pdf"] as const) {
      if (!s.formats.includes(variant)) continue
      const base = variant === "pdf" ? "book" : "book-print"
      writeFileSync(join(dir, `${base}.html`), printHtml(book, variant, coverHref))
      out(`${base}.html`)
      if (!this.o.chrome) {
        notDone.push(`${base}.pdf not rendered: no headless Chromium (SEOMEOW_BOOK_CHROME); open ${base}.html in a browser and print to PDF`)
        continue
      }
      try {
        htmlToPdf(this.o.chrome, join(dir, `${base}.html`), join(dir, `${base}.pdf`))
        out(`${base}.pdf`, pdfPages(readFileSync(join(dir, `${base}.pdf`))))
      } catch (e) {
        notDone.push(`${base}.pdf not rendered: ${(e as Error).message}`)
      }
    }
    if (s.formats.includes("print_pdf")) notDone.push("print PDF: 3 mm bleed on each side, no crop marks (Chromium does not draw them)")
    if (!sel.forward_mark_available) notDone.push("forwarded posts are not excluded: the public API has no forward mark yet (backend task B1)")
    const counts: Record<string, number> = {}
    for (const e of edits.values()) counts[e.status] = (counts[e.status] ?? 0) + 1
    const report: BuildReport = {
      ...est,
      language: lang,
      structure: s.structure,
      formats: s.formats,
      plan: { method: plan.method, ...(plan.warning ? { warning: plan.warning } : {}), chapters: plan.chapters.map((c) => ({ title: c.title, posts: c.posts.length })) },
      edits: counts,
      edit_notes: [...edits.entries()].filter(([, e]) => e.reason).map(([slug, e]) => ({ slug, status: e.status, reason: e.reason })),
      images: { in_book: book.stats.images, skipped: images.skipped },
      cover,
      outputs,
      ...(epubCheck ? { epub_check: epubCheck } : {}),
      ...(epubcheck ? { epubcheck } : {}),
      not_done: notDone,
    }
    writeFileSync(join(dir, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
    return report
  }
}
