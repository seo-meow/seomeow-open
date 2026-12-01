/**
 * A post's content tree as XHTML for the book (one rule for the EPUB and the print HTML).
 *
 *   Paragraph, Heading, Blockquote, Pre, Code   p, h3, blockquote, pre, code
 *   Text, Bold, Italic, Underline, Strikethrough  text (line breaks kept), strong, em, span.u, s
 *   Spoiler                                       plain text (a book cannot hide it)
 *   TextLink, Url, Email, SeomeowChannelLink      a link (http, https and mailto only); in print the
 *                                                 address follows in brackets
 *   Mention, Hashtag, Cashtag, BotCommand, ...    text as is, no link
 *   SeomeowPostLink                               a link to the post's place in this book when it is
 *                                                 in the book, otherwise to the post on the blog
 *   Image, ImageGallery                           figure with the image inside the book file (only
 *                                                 the ones the caller resolved; never a remote src)
 *   anything else                                 its text, escaped, without markup
 *
 * Every string is escaped, characters XML forbids are dropped: nothing from a post or a model ever
 * becomes markup. Block nodes found inside a paragraph close it and open a new one (XHTML does not
 * allow a figure or a quote inside p).
 */
import type { ContentNode } from "@seomeow/sdk"

export interface RenderContext {
  /** Local href of an image (e.g. "images/img-003.jpg") or null to leave it out. */
  image?(url: string, node: ContentNode): string | null
  /** href of a post inside this book (e.g. "ch-002.xhtml#post-12"), or null when it is not in it. */
  internal?(slug: string): string | null
  /** print: link addresses are shown in brackets after the text. */
  print?: boolean
}

// XML 1.0 allows tab, LF, CR and everything from U+0020 except surrogates and U+FFFE/U+FFFF.
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

export function cleanText(s: string): string {
  return s.replace(INVALID_XML, "")
}

export function escapeXml(s: string): string {
  return cleanText(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

/** Only addresses a reader can open; everything else stays text. */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const v = raw.trim()
  if (/^mailto:[^\s<>"]+@[^\s<>"]+$/i.test(v)) return v
  try {
    const u = new URL(v)
    if (u.protocol !== "https:" && u.protocol !== "http:") return null
    if (u.username || u.password) return null
    return u.toString()
  } catch {
    return null
  }
}

const BLOCK = new Set(["Paragraph", "Heading", "Blockquote", "Pre", "Image", "ImageGallery", "Block"])
const PLAIN = new Set(["Mention", "TextMention", "Hashtag", "Cashtag", "BotCommand", "PhoneNumber", "Spoiler", "CustomEmoji"])

function textOf(n: ContentNode): string {
  if (typeof n.text === "string") return n.text
  return (n.content ?? []).map(textOf).join("")
}

function textHtml(s: string): string {
  return escapeXml(s).replace(/\r?\n/g, "<br/>")
}

function link(href: string | null, inner: string, ctx: RenderContext, showUrl = true): string {
  if (!href) return inner
  const tail = ctx.print && showUrl && !href.startsWith("#") && !href.includes(".xhtml#") ? ` <span class="url">(${escapeXml(href.replace(/^mailto:/, ""))})</span>` : ""
  return `<a href="${escapeXml(href)}">${inner}</a>${tail}`
}

function inline(n: ContentNode, ctx: RenderContext): string {
  const kids = () => (n.content ?? []).map((c) => (BLOCK.has(c.type) ? textHtml(textOf(c)) : inline(c, ctx))).join("")
  switch (n.type) {
    case "Text":
      return textHtml(n.text ?? "")
    case "Bold":
      return `<strong>${kids()}</strong>`
    case "Italic":
      return `<em>${kids()}</em>`
    case "Underline":
      return `<span class="u">${kids()}</span>`
    case "Strikethrough":
      return `<s>${kids()}</s>`
    case "Code":
      return `<code>${textHtml(textOf(n))}</code>`
    case "TextLink":
      return link(safeHref(n.url), kids(), ctx)
    case "SeomeowChannelLink":
      return link(safeHref(n.url), kids(), ctx)
    case "Url": {
      const t = textOf(n)
      return link(safeHref(t) ?? safeHref(n.url), textHtml(t), ctx, false)
    }
    case "Email": {
      const t = textOf(n).trim()
      return link(safeHref(`mailto:${t}`), textHtml(t), ctx, false)
    }
    case "SeomeowPostLink": {
      const slug = (n.post as { slug?: unknown } | undefined)?.slug
      const inside = typeof slug === "string" ? (ctx.internal?.(slug) ?? null) : null
      return link(inside ?? safeHref(n.url), kids(), ctx)
    }
    default:
      if (PLAIN.has(n.type)) return textHtml(textOf(n))
      return n.content ? kids() : textHtml(n.text ?? "")
  }
}

function figure(n: ContentNode, ctx: RenderContext): string {
  const url = typeof n.url === "string" ? n.url : ""
  const href = url && ctx.image ? ctx.image(url, n) : null
  if (!href) return ""
  const alt = typeof n.alt === "string" ? n.alt : ""
  const caption = alt ? `<figcaption>${escapeXml(alt)}</figcaption>` : ""
  return `<figure><img src="${escapeXml(href)}" alt="${escapeXml(alt)}"/>${caption}</figure>`
}

function block(n: ContentNode, ctx: RenderContext): string {
  switch (n.type) {
    case "Block":
      return (n.content ?? []).map((c) => block(c, ctx)).join("\n")
    case "Image":
      return figure(n, ctx)
    case "ImageGallery":
      return (n.content ?? []).filter((c) => c.type === "Image").map((c) => figure(c, ctx)).join("\n")
    case "Pre":
      return `<pre>${escapeXml(textOf(n))}</pre>`
    case "Blockquote": {
      const inner = paragraphs(n, ctx, "p")
      return inner ? `<blockquote>${inner}</blockquote>` : ""
    }
    case "Heading":
      return paragraphs(n, ctx, "h3")
    case "Paragraph":
      return paragraphs(n, ctx, "p")
    default: {
      const html = inline(n, ctx)
      return html.trim() ? `<p>${html}</p>` : ""
    }
  }
}

/** Children of a paragraph-like node: inline runs become `<tag>`, block children are lifted out. */
function paragraphs(n: ContentNode, ctx: RenderContext, tag: string): string {
  const out: string[] = []
  let run = ""
  const flush = () => {
    const trimmed = run.replace(/^(\s|<br\/>)+|(\s|<br\/>)+$/g, "")
    if (trimmed) out.push(`<${tag}>${trimmed}</${tag}>`)
    run = ""
  }
  for (const c of n.content ?? (n.text !== undefined ? [{ type: "Text", text: n.text }] : [])) {
    if (BLOCK.has(c.type) && c.type !== "Paragraph") {
      flush()
      const b = block(c, ctx)
      if (b) out.push(b)
    } else if (c.type === "Paragraph") {
      flush()
      out.push(paragraphs(c, ctx, tag))
    } else run += inline(c, ctx)
  }
  flush()
  return out.filter(Boolean).join("\n")
}

export function contentToXhtml(root: ContentNode | null | undefined, ctx: RenderContext = {}): string {
  if (!root) return ""
  return block(root.type === "Block" || BLOCK.has(root.type) ? root : { type: "Block", content: [root] }, ctx)
}

/** Every image URL of a post, in reading order (Image and ImageGallery). */
export function imageUrls(root: ContentNode | null | undefined): string[] {
  const out: string[] = []
  const walk = (n: ContentNode) => {
    if (n.type === "Image" && typeof n.url === "string") out.push(n.url)
    for (const c of n.content ?? []) walk(c)
  }
  if (root) walk(root)
  return out
}
