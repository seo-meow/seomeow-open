/**
 * The book service: selects posts through the public API, edits them (optional, off without a
 * model), lays them out in chapters, and writes the EPUB, the print HTML and, with a headless
 * Chromium, the PDFs. Everything lands in one folder per channel with a report.json.
 *
 * Off: nothing is fetched and nothing is built (ExtensionOffError); the settings and the books
 * already built stay. Money guard: editing with a real model needs an explicit confirmation that
 * names the characters it sends, and a per-run character limit.
 *
 * The output folder is replaced only after a build succeeds: everything is written to a sibling
 * work folder first, an uploaded cover is read before anything is touched, and a failed build
 * (network, browser, a bad cover) leaves the previous book where it was.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"

import { type ChannelInfo, type ContentNode, contentToText, createClient, type GetWithBody, SeoMeowClient } from "@seomeow/sdk"

import { ImageFetcher, sniffImage } from "./assets.js"
import { assemble, type Book, detectLanguage } from "./book.js"
import { planChapters, type Plan } from "./chapters.js"
import { COVER_H, COVER_W } from "./cover.js"
import { editableLeaves, type EditOutcome, editPost } from "./edit.js"
import { buildEpub } from "./epub.js"
import { htmlToPdf, pdfPages, printHtml, svgToPng } from "./print.js"
import type { Provider, Usage } from "./providers.js"
import { type Selection, selectPosts } from "./select.js"
import type { BookSettings, Installation } from "./state.js"
import { SettingsError } from "./state.js"
import { loadStoryPlan, planStory, type StoryOptions, type StoryPlanFile, storyPlanFile } from "./story.js"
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
  /** Most listing pages walked (50 posts each). Default 60. */
  maxPages?: number
  /** Characters sent to the model per run. Default 60000. */
  maxChars?: number
  images?: boolean
  title?: string
  author?: string
  coverFile?: string
  now?: () => Date
  /** Story plan: a saved plan (story-plan.json) instead of a model call, and the arc's limits and voice. */
  storyPlan?: StoryPlanFile
  story?: StoryOptions
  /**
   * Posts whose title or text holds any of these words (case-insensitive) are left out before
   * anything else: names under NDA, people who did not agree to be in a book. Only the count is reported.
   */
  excludeWords?: string[]
  /** --plan: the chapter structure for this run, over the saved setting. */
  structure?: BookSettings["structure"]
}

export interface Estimate {
  blog: string
  posts: number
  chars: number
  pages_a5: number
  excluded: { ads: number; violation: number; forwarded: number | "not marked in the public API"; out_of_period: number; failed: number }
  via: Selection["via"]
  /** Posts that passed the rules before the max_posts cut; `posts` is the oldest max_posts of them. */
  matched: number
  max_posts: number
  truncated: boolean
  /** false: the listing stopped at its page limit, so more posts exist than were looked at. */
  list_complete: boolean
  /** Plain lines about the limits above (empty when the book holds every matching post). */
  warnings: string[]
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
  plan: { method: string; warning?: string; chapters: { title: string; posts: number; stage?: string; bridge?: string }[]; left_out?: string[] }
  /** Posts left out by --exclude-words (the words are not written anywhere). */
  excluded_by_words?: number
  /** Model calls of this build (plan and editing); cost_usd when the endpoint reports it. */
  model_usage?: Usage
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
    return this.o.structure ? { ...s, structure: this.o.structure } : s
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
      return await selectPosts(this.client, s.scope, { maxPosts: this.o.maxPosts, maxPages: this.o.maxPages })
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
      matched: sel.matched,
      max_posts: sel.max_posts,
      truncated: sel.truncated,
      list_complete: sel.list_complete,
      warnings: limitWarnings(sel),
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

  /** The uploaded cover, read and checked before any request or file change. */
  private readCover(): NonNullable<Book["coverRaster"]> {
    let data: Buffer
    try {
      data = readFileSync(this.o.coverFile!)
    } catch (e) {
      throw new SettingsError(`--cover-file ${this.o.coverFile}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`)
    }
    const type = sniffImage(data)
    if (type !== "image/jpeg" && type !== "image/png") throw new SettingsError("--cover-file must be a JPEG or PNG (checked by its first bytes)")
    if (data.length > 10 * 1024 * 1024) throw new SettingsError("--cover-file is larger than 10 MB")
    return { data, mediaType: type, ext: type === "image/png" ? "png" : "jpg" }
  }

  async build(opts: { confirm?: boolean } = {}): Promise<BuildReport> {
    const s = this.requireOn()
    const uploaded = s.cover === "upload" ? this.readCover() : undefined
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
    // Words that keep a post out of the book (NDA, private people): before the plan, so no model sees those posts.
    const words = (this.o.excludeWords ?? []).map((w) => w.trim().toLocaleLowerCase()).filter(Boolean)
    const blocked = (p: (typeof sel.posts)[number]) => {
      const text = `${p.title ?? ""}\n${contentToText(p.content)}`.toLocaleLowerCase()
      return words.some((w) => text.includes(w))
    }
    const candidates = words.length ? sel.posts.filter((p) => !blocked(p)) : sel.posts
    const excludedByWords = sel.posts.length - candidates.length
    if (!candidates.length) throw new BlogError("every post matches --exclude-words: nothing to put in a book")
    // The plan first: a story keeps only some posts, and only those are edited.
    const story = s.structure === "story" ? (this.o.storyPlan ? loadStoryPlan(this.o.storyPlan, candidates, this.o.story) : await planStory(candidates, lang, provider, this.o.story)) : null
    const plan: Plan =
      s.structure === "story"
        ? story!
        : await planChapters(candidates, s.structure, lang, provider)
    if (plan.method === "story-model" || plan.method === "story-file")
      notes.push(
        lang === "ru"
          ? `Сюжетный режим: порядок глав, их названия и связки «От редактора» предложены ${plan.method === "story-model" ? `моделью ${provider.model}` : this.o.storyPlan?.model ? `моделью ${this.o.storyPlan.model} и проверены редактором` : "редактором"}; тексты постов - слова автора${s.editing === "typos" ? ", исправлены только опечатки, нецензурные слова убраны" : ""}. В книге ${plan.chapters.reduce((n, c) => n + c.posts.length, 0)} из ${candidates.length} постов.`
          : `Story mode: the chapter order, titles and the "Editor's note" bridges were suggested by ${plan.method === "story-model" ? `the model ${provider.model}` : this.o.storyPlan?.model ? `the model ${this.o.storyPlan.model} and checked by an editor` : "an editor"}; the post texts are the author's${s.editing === "typos" ? ", only typos fixed, obscene words removed" : ""}. The book holds ${plan.chapters.reduce((n, c) => n + c.posts.length, 0)} of ${candidates.length} posts.`,
      )
    // Editing, on copies of the trees.
    const trees = new Map<string, ContentNode>()
    const edits = new Map<string, EditOutcome>()
    const budget = { left: this.o.maxChars ?? 60_000 }
    for (const p of plan.chapters.flatMap((c) => c.posts)) {
      const tree = structuredClone(p.content)
      edits.set(p.slug, await editPost(tree, s.editing, provider, lang, budget))
      trees.set(p.slug, tree)
    }
    if (s.editing !== "as_is" && provider.demo)
      notes.push(lang === "ru" ? "Редактура: демо-режим без модели, убраны только лишние пробелы. Тексты постов - как в канале." : "Editing: demo mode without a model, only extra spaces removed. The post texts are as in the channel.")
    if (s.editing !== "as_is" && !provider.demo)
      notes.push(
        s.editing === "typos"
          ? lang === "ru"
            ? `Правка: модель ${provider.model} исправила только опечатки; каждая правка проверена - слова автора не заменены, нецензурные слова убраны.`
            : `Proofreading: the model ${provider.model} fixed typos only; every edit was checked - the author's words were not replaced, obscene words removed.`
          : lang === "ru"
            ? `Редактура: модель ${provider.model}, режим ${s.editing === "light" ? "бережный" : "глубокий"}. Модель старается сохранить голос автора, но правки стоит перечитать.`
            : `Editing: model ${provider.model}, ${s.editing} mode. The model tries to keep the author's voice; reread the edits.`,
      )
    if (sel.truncated)
      notes.push(lang === "ru" ? `В книге первые ${sel.posts.length} из ${sel.matched} подходящих постов (самые ранние).` : `The book holds the first ${sel.posts.length} of ${sel.matched} matching posts (the earliest).`)
    const images = new ImageFetcher({ blog: this.client.baseUrl, fetch: this.o.fetch ?? fetch })
    const book = await assemble({ channel, plan, trees, edits, language: lang, images: this.o.images === false ? null : images, title: this.o.title, author: this.o.author, now: (this.o.now ?? (() => new Date()))(), notes })
    const final = this.o.outDir
    // The folder is replaced on every build; never wipe a folder this service did not write.
    if (existsSync(final) && readdirSync(final).length && !existsSync(join(final, "report.json"))) throw new SettingsError(`${final} is not empty and holds no report.json: pick another --out`)
    // Write into a sibling work folder; the previous book stays until this build has finished.
    mkdirSync(dirname(final), { recursive: true })
    const dir = mkdtempSync(join(dirname(final), `.${basename(final)}.building-`))
    try {
      if (story) writeFileSync(join(dir, "story-plan.json"), `${JSON.stringify(storyPlanFile(story, plan.method === "story-model" ? provider.model : undefined), null, 2)}\n`)
      const report = await this.write(dir, s, book, sel, est, lang, plan, edits, images, uploaded)
      report.excluded_by_words = excludedByWords
      const usage = provider.usage?.()
      if (usage) report.model_usage = usage
      writeFileSync(join(dir, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
      swapIn(dir, final)
      return report
    } catch (e) {
      rmSync(dir, { recursive: true, force: true })
      throw e
    }
  }

  private async write(
    dir: string,
    s: BookSettings,
    book: Book,
    sel: Selection,
    est: Estimate,
    lang: string,
    plan: Plan,
    edits: Map<string, EditOutcome>,
    images: ImageFetcher,
    uploaded: Book["coverRaster"],
  ): Promise<BuildReport> {
    mkdirSync(join(dir, "images"), { recursive: true })
    for (const img of [...book.images, ...(book.avatar ? [book.avatar] : [])]) writeFileSync(join(dir, img.href), img.data)
    writeFileSync(join(dir, "cover.svg"), book.coverSvg)
    const notDone: string[] = []
    let cover: BuildReport["cover"] = "svg"
    if (uploaded) {
      book.coverRaster = uploaded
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
      plan: {
        method: plan.method,
        ...(plan.warning ? { warning: plan.warning } : {}),
        chapters: plan.chapters.map((c) => ({ title: c.title, posts: c.posts.length, ...(c.stage ? { stage: c.stage } : {}), ...(c.bridge ? { bridge: c.bridge } : {}) })),
        ...(plan.leftOut ? { left_out: plan.leftOut.map((p) => p.slug) } : {}),
      },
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

/** Lines about the book's limits, for the console summary and report.json. */
export function limitWarnings(sel: Selection): string[] {
  const out: string[] = []
  if (sel.truncated)
    out.push(
      `the book holds the first ${sel.posts.length} of ${sel.list_complete ? "" : "at least "}${sel.matched} matching posts (the earliest; limit ${sel.max_posts}, --max-posts): narrow the period or tags (scope.from, scope.to, scope.tags) or raise --max-posts`,
    )
  if (!sel.list_complete)
    out.push(
      `the post list stopped after ${sel.max_pages} pages (${sel.max_pages * sel.page_size} posts): posts beyond that were not looked at; narrow the period or tags, or raise --max-pages`,
    )
  return out
}

/** Puts a finished work folder in place of the previous book; the old one goes only after that. */
function swapIn(work: string, final: string): void {
  const old = existsSync(final) ? `${final}.previous-${process.pid}-${Date.now()}` : null
  if (old) renameSync(final, old)
  try {
    renameSync(work, final)
  } catch (e) {
    if (old) renameSync(old, final)
    throw e
  }
  if (old) rmSync(old, { recursive: true, force: true })
}
