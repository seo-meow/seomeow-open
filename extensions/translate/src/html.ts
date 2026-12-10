/**
 * HTML from a SeoMeow post content tree (the `content` field of GET /api/v1/posts/{slug}); the same
 * renderer as extensions/site-sync/src/html.ts, here fed with the translated tree.
 *
 * Minimal and safe: text is escaped, links keep only http(s), mailto and tel, images get absolute
 * URLs on the blog host. Node types follow the blog's own renderer (Paragraph, Text, Bold, Italic,
 * Underline, Strikethrough, Spoiler, Code, Pre, Blockquote, Heading, Image, ImageGallery, TextLink,
 * Url, Mention, Hashtag, Cashtag, Email, PhoneNumber, SeomeowPostLink, SeomeowChannelLink).
 * An unknown node keeps its text and children, so nothing the author wrote is lost.
 */
import type { ContentNode } from "@seomeow/sdk"

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

/** http(s), mailto and tel only; relative paths resolve against the blog. */
export function safeHref(raw: unknown, base: string): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null
  try {
    const u = new URL(raw.trim(), base)
    return ["http:", "https:", "mailto:", "tel:"].includes(u.protocol) ? u.toString() : null
  } catch {
    return null
  }
}

const INLINE: Record<string, string> = { Bold: "strong", Italic: "em", Underline: "u", Strikethrough: "s", Code: "code" }

export function contentToHtml(root: ContentNode | null | undefined, blogUrl: string): string {
  if (!root) return ""
  const text = (n: ContentNode): string => (typeof n.text === "string" ? n.text : (n.content ?? []).map(text).join(""))
  const kids = (n: ContentNode): string => (n.content ?? []).map(render).join("")
  const link = (href: string | null, inner: string) => (href ? `<a href="${escapeHtml(href)}" rel="noopener">${inner}</a>` : inner)
  const img = (n: ContentNode) => {
    const src = safeHref(n.url, blogUrl)
    return src ? `<img src="${escapeHtml(src)}" alt="" loading="lazy">` : ""
  }

  function render(n: ContentNode): string {
    switch (n.type) {
      case "Root":
      case "Block":
        return kids(n)
      case "Text":
        return escapeHtml(n.text ?? "").replace(/\n/g, "<br>")
      case "Paragraph": {
        const inner = kids(n)
        return inner.trim() ? `<p>${inner}</p>\n` : ""
      }
      case "Heading":
        return `<h2>${kids(n)}</h2>\n`
      case "Blockquote":
        return `<blockquote>${kids(n)}</blockquote>\n`
      case "Pre":
        return `<pre><code>${escapeHtml(text(n))}</code></pre>\n`
      case "Spoiler":
        return `<span class="spoiler">${kids(n)}</span>`
      case "Image":
        return `<figure>${img(n)}</figure>\n`
      case "ImageGallery":
        return `<figure class="gallery">${(n.content ?? []).map(img).join("")}</figure>\n`
      case "TextLink":
      case "SeomeowPostLink":
      case "SeomeowChannelLink":
        return link(safeHref(n.url, blogUrl), kids(n) || escapeHtml(text(n)))
      case "Url":
        return link(safeHref(/^https?:\/\//i.test(text(n)) ? text(n) : `https://${text(n)}`, blogUrl), escapeHtml(text(n)))
      case "Email":
        return link(`mailto:${text(n)}`, escapeHtml(text(n)))
      case "PhoneNumber":
        return link(`tel:${text(n).replace(/[^\d+]/g, "")}`, escapeHtml(text(n)))
      case "Mention": {
        const user = text(n).replace(/^@/, "")
        return /^[A-Za-z0-9_]{4,64}$/.test(user) ? link(`https://t.me/${user}`, escapeHtml(text(n))) : escapeHtml(text(n))
      }
      default: {
        const tag = INLINE[n.type]
        const inner = n.content ? kids(n) : escapeHtml(n.text ?? "")
        return tag ? `<${tag}>${inner}</${tag}>` : inner
      }
    }
  }

  return render(root).trim()
}
