/**
 * The book model: selected posts, edited (or not) and laid out in chapters, with images and the
 * cover resolved. The EPUB and the print HTML are both written from this one model.
 */
import { createHash } from "node:crypto"

import { type ChannelInfo, contentToText, type ContentNode, type PostDetails } from "@seomeow/sdk"

import type { BookImage, ImageFetcher } from "./assets.js"
import type { Chapter, Plan } from "./chapters.js"
import { coverSvg } from "./cover.js"
import type { EditOutcome } from "./edit.js"
import { contentToXhtml, escapeXml, imageUrls } from "./xhtml.js"

export interface BookPost {
  slug: string
  anchor: string
  title: string
  date: string
  dateLabel: string
  url: string
  html: string
  printHtml: string
  chars: number
  edit?: EditOutcome
}

export interface BookChapter {
  title: string
  file: string
  anchor: string
  posts: BookPost[]
  /** Story books: the editor's bridge before the chapter (not the author's words). */
  bridge?: string
}

export interface Book {
  title: string
  author: string
  /** The line under the title: the author, or "Posts of the channel t.me/..." when the author is the channel. */
  byline: string
  language: string
  identifier: string
  modified: string
  channel: { name: string; tgLink: string; baseLink: string }
  periodLabel: string
  chapters: BookChapter[]
  images: BookImage[]
  avatar: BookImage | null
  coverSvg: string
  /** A raster cover: the SVG rendered by a headless browser, or the author's own file. */
  coverRaster?: { data: Buffer; mediaType: "image/png" | "image/jpeg"; ext: "png" | "jpg" }
  stats: { posts: number; chars: number; pages_a5: number; images: number }
  notes: string[]
  /** A story book: chapters open with bridges, and the contents go to the end of the print book. */
  story: boolean
}

/** The label over an editor's bridge, so a reader never takes it for the author's words. */
export const BRIDGE_LABEL: Record<string, string> = { ru: "От редактора", en: "Editor's note" }

const norm = (s: string) => s.replace(/\s+/g, " ").replace(/[\s.!?:;,-]+$/, "").trim().toLowerCase()

/** The heading of a post: its title (first line, at most 100 characters) or its first words. */
export function postTitle(p: PostDetails): { title: string; truncated: boolean } {
  const raw = (p.title ?? "").trim() || contentToText(p.content).trim()
  const first = raw.split(/\r?\n/).find((l) => l.trim())?.trim() ?? ""
  if (!first) return { title: p.slug, truncated: true }
  if (first.length <= 100) return { title: first, truncated: first !== raw.replace(/\s+$/, "") }
  const cut = first.slice(0, 100).replace(/\s+\S*$/, "")
  return { title: `${cut || first.slice(0, 100)}...`, truncated: true }
}

/**
 * A copy of `tree` without the first text block when, in `original`, that block only repeats the
 * title. The check runs on the original (an edited first line no longer equals the title), the
 * block is dropped from the tree that goes into the book.
 */
export function dropTitleBlock(tree: ContentNode, title: string, original: ContentNode = tree): ContentNode {
  const src = original.content ?? []
  const i = src.findIndex((c) => c.type !== "Image" && c.type !== "ImageGallery")
  if (i < 0) return tree
  if (norm(contentToText({ type: "Block", content: [src[i]!] })) !== norm(title)) return tree
  const content = tree.content ?? []
  return { ...tree, content: [...content.slice(0, i), ...content.slice(i + 1)] }
}

export function detectLanguage(posts: PostDetails[]): string {
  const sample = posts.slice(0, 30).map((p) => contentToText(p.content)).join(" ")
  const letters = sample.match(/\p{L}/gu)?.length ?? 0
  const cyr = sample.match(/\p{Script=Cyrillic}/gu)?.length ?? 0
  return letters && cyr / letters > 0.3 ? "ru" : "en"
}

function uuidFrom(text: string): string {
  const h = createHash("sha256").update(text).digest("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export function formatDate(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso))
}

const T = {
  ru: { by: "Посты канала", period: (a: string, b: string) => `${a} - ${b}` },
  en: { by: "Posts of the channel", period: (a: string, b: string) => `${a} - ${b}` },
}

export interface AssembleInput {
  channel: ChannelInfo
  plan: Plan
  /** Post trees after editing, by slug (the original tree when not edited). */
  trees: Map<string, ContentNode>
  edits: Map<string, EditOutcome>
  language: string
  images: ImageFetcher | null
  title?: string
  author?: string
  now: Date
  notes: string[]
}

export async function assemble(i: AssembleInput): Promise<Book> {
  const lang = i.language
  const chapters: BookChapter[] = []
  const location = new Map<string, string>()
  let n = 0
  i.plan.chapters.forEach((c: Chapter, ci) => {
    const file = `ch-${String(ci + 1).padStart(3, "0")}.xhtml`
    const posts: BookPost[] = c.posts.map((p) => {
      n++
      const anchor = `post-${n}`
      location.set(p.slug, `${file}#${anchor}`)
      const { title } = postTitle(p)
      return { slug: p.slug, anchor, title, date: p.createdAt, dateLabel: formatDate(p.createdAt, lang), url: `${i.channel.baseLink.replace(/\/+$/, "")}/post/${encodeURIComponent(p.slug)}`, html: "", printHtml: "", chars: 0 }
    })
    chapters.push({ title: c.title, file, anchor: `chapter-${ci + 1}`, posts, ...(c.bridge ? { bridge: c.bridge } : {}) })
  })
  const bySlug = new Map(i.plan.chapters.flatMap((c) => c.posts).map((p) => [p.slug, p]))
  // Images first, in reading order, so every post sees the same names in both outputs.
  const resolved = new Map<string, string>()
  if (i.images) {
    for (const c of chapters)
      for (const bp of c.posts) {
        const tree = i.trees.get(bp.slug) ?? bySlug.get(bp.slug)!.content
        for (const url of imageUrls(tree)) {
          if (resolved.has(url)) continue
          const img = await i.images.get(url)
          if (img) resolved.set(url, img.href)
        }
      }
  }
  let chars = 0
  for (const c of chapters)
    for (const bp of c.posts) {
      const post = bySlug.get(bp.slug)!
      const { title, truncated } = postTitle(post)
      const tree0 = i.trees.get(bp.slug) ?? post.content
      const tree = truncated ? tree0 : dropTitleBlock(tree0, post.title ?? title, post.content)
      const image = (url: string) => resolved.get(url) ?? null
      bp.html = contentToXhtml(tree, { image, internal: (slug) => location.get(slug) ?? null })
      bp.printHtml = contentToXhtml(tree, { image, internal: (slug) => (location.has(slug) ? `#${location.get(slug)!.split("#")[1]}` : null), print: true })
      bp.chars = contentToText(tree0).length
      bp.edit = i.edits.get(bp.slug)
      chars += bp.chars
    }
  const allPosts = chapters.flatMap((c) => c.posts)
  const dates = allPosts.map((p) => p.date).sort((a, b) => Date.parse(a) - Date.parse(b))
  const first = dates[0]
  const last = dates.at(-1)
  const periodLabel = first && last ? T[lang as "ru" | "en"]?.period(formatDate(first, lang), formatDate(last, lang)) ?? `${first.slice(0, 10)} - ${last.slice(0, 10)}` : ""
  const title = i.title?.trim() || i.plan.bookTitle?.trim() || i.channel.name
  const author = i.author?.trim() || i.channel.name
  const avatar = i.channel.image && i.images ? await i.images.get(i.channel.image, "avatar") : null
  const footer = i.channel.tgLink.replace(/^https?:\/\//, "")
  return {
    title,
    author,
    byline: author === title ? `${(T[lang as "ru" | "en"] ?? T.en).by} ${footer}` : author,
    language: lang,
    identifier: `urn:uuid:${uuidFrom(`${i.channel.baseLink}|${allPosts.map((p) => p.slug).join(",")}|${title}`)}`,
    modified: i.now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    channel: { name: i.channel.name, tgLink: i.channel.tgLink, baseLink: i.channel.baseLink },
    periodLabel,
    chapters,
    images: i.images ? i.images.images.filter((img) => img.href.startsWith("images/img-")) : [],
    avatar,
    coverSvg: coverSvg({ title, author: author === title ? (T[lang as "ru" | "en"] ?? T.en).by : author, subtitle: periodLabel, footer, avatar }),
    stats: { posts: allPosts.length, chars, pages_a5: Math.max(1, Math.ceil(chars / 2000)), images: resolved.size },
    notes: i.notes,
    story: i.plan.method === "story-model" || i.plan.method === "story-file",
  }
}

/** The colophon text: where the book comes from, in the book's language. */
export function colophon(b: Book): string {
  const ru = b.language === "ru"
  const lines = ru
    ? [
        `Книга собрана из ${b.stats.posts} постов канала «${escapeXml(b.channel.name)}» (${escapeXml(b.channel.tgLink)})${b.periodLabel ? `, ${escapeXml(b.periodLabel)}` : ""}.`,
        `Оригиналы постов: ${escapeXml(b.channel.baseLink)}.`,
        `Собрано расширением book (SeoMeow, открытый код) ${escapeXml(formatDate(b.modified, "ru"))}.`,
      ]
    : [
        `This book is made of ${b.stats.posts} posts of the channel "${escapeXml(b.channel.name)}" (${escapeXml(b.channel.tgLink)})${b.periodLabel ? `, ${escapeXml(b.periodLabel)}` : ""}.`,
        `The original posts: ${escapeXml(b.channel.baseLink)}.`,
        `Built with the book extension (SeoMeow, open source) on ${escapeXml(formatDate(b.modified, "en"))}.`,
      ]
  return [...lines, ...b.notes.map(escapeXml)].map((l) => `<p>${l}</p>`).join("\n")
}
