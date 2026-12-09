import type { ContentNode, PostDetails } from "@seomeow/sdk"

/**
 * files: the platform accepts a document attached to a post (VK wall.post `doc`, MAX `file`, LinkedIn Documents API).
 * Auto adapters never upload documents; a file always reaches readers as a link to the original post.
 * reason: one plain sentence for the author; auto platforms keep the setup note.
 */
export const PLATFORMS = {
  vk: { name: "ВКонтакте", limit: 16384, auto: false, thread: false, images: 10, files: true, home: "https://vk.com", reason: "ВКонтакте не даёт сторонним приложениям публиковать на стене - доступ выдают в исключительных случаях" },
  max: { name: "MAX", limit: 4000, auto: false, thread: false, images: 10, files: true, home: "https://max.ru", reason: "Ботов MAX подключают только проверенным компаниям, ИП и самозанятым из РФ" },
  dzen: { name: "Дзен", limit: 10000, auto: false, thread: false, images: 10, files: false, home: "https://dzen.ru", reason: "Открытого API публикации для автора мы не нашли; длина здесь с запасом" },
  ok: { name: "Одноклассники", limit: 10000, auto: false, thread: false, images: 10, files: false, home: "https://ok.ru", reason: "Публиковать из стороннего приложения можно только после согласования с Одноклассниками; длина здесь с запасом" },
  x: { name: "X", limit: 280, auto: false, thread: true, images: 4, files: false, home: "https://x.com", reason: "API платный: пост со ссылкой стоит $0.20" },
  threads: { name: "Threads", limit: 500, auto: true, thread: true, images: 1, files: false, home: "https://www.threads.com", reason: "Свой OAuth-токен; для треда также threads_manage_replies" },
  bluesky: { name: "Bluesky", limit: 300, auto: true, thread: true, images: 4, files: false, home: "https://bsky.app", reason: "Свой app password" },
  mastodon: { name: "Mastodon", limit: 500, auto: true, thread: true, images: 4, files: false, home: "https://joinmastodon.org", reason: "Токен своего сервера: write:statuses, write:media" },
  linkedin: { name: "LinkedIn", limit: 3000, auto: true, thread: false, images: 1, files: true, home: "https://www.linkedin.com", reason: "OAuth: w_member_social; собственный Person URN" },
  facebook: { name: "Facebook-страницы", limit: 5000, auto: true, thread: false, images: 1, files: false, home: "https://www.facebook.com", reason: "Page access token; лимит здесь консервативный" },
  instagram: { name: "Instagram", limit: 2200, auto: false, thread: false, images: 10, files: false, home: "https://www.instagram.com", reason: "Публиковать через API можно только с профессионального аккаунта, с личного - вручную" },
} as const
export type Platform = keyof typeof PLATFORMS
export const PLATFORM_IDS = Object.keys(PLATFORMS) as Platform[]
export interface Image { url: string; alt: string }
export interface Attachment { name: string; url: string }
export interface Post { id: string; url: string; title: string; text: string; images: Image[]; files?: Attachment[]; createdAt: string }
/** full: whole text, a thread where the platform has threads; teaser: the opening and a link; short: one post of at most SHORT characters. */
export type Variant = "full" | "teaser" | "short"
export const VARIANTS: Variant[] = ["full", "teaser", "short"]
export const SHORT = 500
/** text: the author's own wording per part, checked against the same limit; replaces the generated parts. */
export interface FormatOptions { variant?: Variant; text?: string[] }
export type Schedule = "now" | "native" | "queue" | "reminder"
export interface Plan {
  platform: Platform; name: string; mode: "auto" | "manual"; variant: Variant; edited: boolean; limit: number; parts: string[]; counts: number[]; images: Image[]
  /** Files the author attaches by hand (manual platform that accepts files); the rest stay a link to the original. */
  files: Attachment[]; fileLinks: Attachment[]; warnings: string[]; publishAt?: string; schedule?: Schedule
}
export const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const graphemes = (s: string): string[] => Array.from(new Intl.Segmenter("ru", { granularity: "grapheme" }).segment(s), x => x.segment)
/** UTF-16 for conservative portability; Bluesky uses graphemes, X uses weighted text. */
export function count(s: string, platform: Platform): number {
  if (platform === "bluesky") return graphemes(s).length
  if (platform === "threads") return Array.from(s).reduce((n, c) => n + (/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]/u.test(c) ? Buffer.byteLength(c) : c.length), 0)
  if (platform === "x") return Array.from(s.replace(/https?:\/\/[^\s]+/g, "a".repeat(23))).reduce((n, c) => n + (c.codePointAt(0)! > 0x10ff ? 2 : 1), 0)
  return s.length
}
const fits = (s: string, size: number, platform: Platform): boolean => count(s, platform) <= size && (platform !== "bluesky" || Buffer.byteLength(s) <= size * 10)
function cut(s: string, size: number, platform: Platform): string {
  let out = ""
  for (const c of graphemes(s)) { if (!fits(out + c, size, platform)) break; out += c }
  return out
}
/** Where to end a thread part: paragraph, then sentence, then clause, then word. Never in the first 40% of the part. */
export function breakAt(chunk: string): number {
  const floor = Math.floor(chunk.length * 0.4)
  const last = (re: RegExp): number => {
    let at = -1
    for (const m of chunk.matchAll(re)) if (m.index! + m[0].length > floor) at = m.index! + m[0].length
    return at
  }
  for (const re of [/\n\s*\n/g, /[.!?…»)]+(?=\s)/g, /[,;:]+(?=\s)|\s[-–—](?=\s)/g, /\s/g]) {
    const at = last(re)
    if (at > 0) return at
  }
  return chunk.length
}
export function fromApi(detail: PostDetails, blog: string): Post {
  const base = new URL(blog)
  const images: Image[] = []
  function walk(n: ContentNode): string {
    if (n.type === "Image") {
      const raw = typeof n.url === "string" ? n.url : typeof n.id === "string" ? `/cdn/m/${encodeURIComponent(n.id)}/p.jpg` : ""
      if (raw) {
        const u = new URL(raw, base)
        if (u.origin === base.origin && u.pathname.startsWith("/cdn/") && !images.some(i => i.url === u.href)) images.push({ url: u.href, alt: typeof n.alt === "string" ? n.alt : "Изображение из поста" })
      }
      return ""
    }
    const text = n.text ?? (n.content ?? []).map(walk).join("")
    if (["TextLink", "SeomeowPostLink", "SeomeowChannelLink"].includes(n.type) && typeof n.url === "string" && /^https?:\/\//i.test(n.url)) return `${text} (${n.url})`
    if (["Paragraph", "Heading", "Blockquote", "Pre"].includes(n.type)) return `${text}\n\n`
    return text
  }
  const text = walk(detail.content).replace(/\n{3,}/g, "\n\n").trim()
  return { id: detail.id, url: new URL(`/post/${encodeURIComponent(detail.slug)}`, base).href, title: detail.title ?? "Пост", text, images, createdAt: detail.createdAt }
}
export function format(post: Post, platform: Platform, options: FormatOptions = {}): Plan {
  const p = PLATFORMS[platform]
  const variant = options.variant ?? "full"
  if (!VARIANTS.includes(variant)) throw new Error(`Unknown variant: ${variant}`)
  const url = new URL(post.url)
  if (url.protocol !== "https:") throw new Error("Original post must use https")
  const footer = `\n\nЧитать полностью: ${url.href}`
  if (count(footer, platform) > p.limit - 20) throw new Error("Original URL is too long")
  const warnings: string[] = []
  let text = post.text.trim()
  if (!text) throw new Error("Empty post")
  // Long URLs must not be broken into unusable thread fragments.
  text = text.replace(/https?:\/\/[^\s]+/g, u => {
    if (count(u, platform) <= p.limit - count(footer, platform) - 16) return u
    warnings.push("Длинная ссылка доступна в оригинале")
    return "[ссылка в оригинале]"
  })
  let parts: string[]
  const single = (body: string, size: number): string => fits(body + footer, size, platform) ? body + footer : cut(body, size - count(footer, platform) - 3, platform).trimEnd() + "..." + footer
  if (options.text) {
    parts = options.text.map(s => s.trim()).filter(Boolean)
    if (!parts.length) throw new Error("Empty edited text")
    if (parts.length > 1 && !p.thread) throw new Error(`${p.name} has no threads; keep the edited text in one part`)
    if (parts.length > 100) throw new Error("Post needs more than 100 thread parts")
    warnings.push("Текст поправлен вручную")
  } else if (variant === "teaser") {
    const paragraphs = text.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean)
    const opening = paragraphs.slice(0, paragraphs[0] === post.title.trim() && paragraphs.length > 1 ? 2 : 1).join("\n\n")
    parts = [single(opening, p.limit)]
  } else if (variant === "short") {
    parts = [single(text, Math.min(p.limit, SHORT))]
    if (parts[0] !== text + footer) warnings.push("Текст сокращён, полная версия по ссылке")
  } else if (fits(text + footer, p.limit, platform)) parts = [text + footer]
  else if (!p.thread) {
    parts = [single(text, p.limit)]
    warnings.push("Текст сокращён, полная версия по ссылке")
  } else {
    // Reserve footer and numbering space on every part; keeps the last part within the limit too.
    const capacity = p.limit - count(footer, platform) - 16
    const chunks: string[] = []
    while (text) {
      let chunk = cut(text, capacity, platform)
      if (chunk.length < text.length) chunk = chunk.slice(0, breakAt(chunk))
      if (!chunk) throw new Error("Cannot split post")
      chunks.push(chunk.trim())
      text = text.slice(chunk.length).trimStart()
      if (chunks.length > 100) throw new Error("Post needs more than 100 thread parts")
    }
    parts = chunks.map((c, i) => `${c}\n\n(${i + 1}/${chunks.length})${i === chunks.length - 1 ? footer : ""}`)
  }
  if (post.images.length > p.images) warnings.push(`Картинки: первые ${p.images} из ${post.images.length}, остальные в оригинале`)
  warnings.push("Оформление переведено в обычный текст; ссылки и хэштеги сохранены. Видео остаётся в оригинале")
  const files = post.files ?? []
  const attach = !p.auto && p.files
  if (files.length) warnings.push(attach ? "Файлы прикрепи вручную" : "Файлы - ссылкой на оригинал")
  const counts = parts.map(s => count(s, platform))
  if (parts.some(s => !fits(s, p.limit, platform))) throw new Error(`Limit exceeded: ${platform}`)
  return { platform, name: p.name, mode: p.auto ? "auto" : "manual", variant, edited: Boolean(options.text), limit: p.limit, parts, counts, images: post.images.slice(0, p.images), files: attach ? files : [], fileLinks: attach ? [] : files, warnings }
}
