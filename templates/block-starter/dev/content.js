/**
 * Renders a post content tree from the public API into HTML with the blog look. Text is always
 * escaped; links keep only https:, mailto: and tel:; images only https: (or data: in fixtures).
 * No script, style, iframe or event attribute can come out of here.
 */
import { esc, safeSrc } from "../src/lib/html.js"
import { assetUrl } from "../src/lib/seomeow-api.js"

function href(url) {
  try {
    const u = new URL(String(url))
    return ["https:", "http:", "mailto:", "tel:"].includes(u.protocol) ? u.toString() : null
  } catch {
    return null
  }
}

function textOf(node) {
  if (typeof node?.text === "string") return node.text
  return (node?.content ?? []).map(textOf).join("")
}

const HEADINGS = { H1: "h2", H2: "h3", H3: "h4", H4: "h5", H5: "h5" }

export function renderContent(node, origin) {
  const kids = (n) => (Array.isArray(n.content) ? n.content.map((c) => renderContent(c, origin)).join("") : "")
  if (!node || typeof node !== "object") return ""
  switch (node.type) {
    case "Block":
      return `<div class="post-body">${kids(node)}</div>`
    case "Paragraph": {
      const inner = kids(node)
      return /<(?:blockquote|pre|figure|div)/.test(inner) ? `<div class="p">${inner}</div>` : `<p>${inner}</p>`
    }
    case "Heading": {
      const tag = HEADINGS[node.size] ?? "h3"
      return `<${tag}>${kids(node)}</${tag}>`
    }
    case "Text":
      return esc(node.text ?? "").replace(/\n/g, "<br>")
    case "Bold":
      return `<strong>${kids(node)}</strong>`
    case "Italic":
      return `<em>${kids(node)}</em>`
    case "Underline":
      return `<u>${kids(node)}</u>`
    case "Strikethrough":
      return `<s>${kids(node)}</s>`
    case "Spoiler":
      return `<span class="spoiler">${kids(node)}</span>`
    case "Code":
      return `<code>${esc(textOf(node))}</code>`
    case "Pre":
      return `<pre><code>${esc(textOf(node))}</code></pre>`
    case "Blockquote":
      return `<blockquote>${kids(node)}</blockquote>`
    case "Image": {
      const src = safeSrc(assetUrl(origin, node.url))
      return src ? `<figure><img src="${esc(src)}" alt="" loading="lazy"></figure>` : ""
    }
    case "ImageGallery": {
      const items = (node.content ?? [])
        .map((u) => safeSrc(assetUrl(origin, typeof u === "string" ? u : u?.url)))
        .filter(Boolean)
        .map((src) => `<img src="${esc(src)}" alt="" loading="lazy">`)
        .join("")
      return items ? `<figure class="gallery">${items}</figure>` : ""
    }
    case "TextLink":
    case "SeomeowChannelLink":
    case "SeomeowPostLink":
    case "TextMention": {
      const url = href(node.url)
      return url ? `<a href="${esc(url)}" rel="nofollow noopener" target="_blank">${kids(node) || esc(url)}</a>` : kids(node)
    }
    case "Url": {
      const t = textOf(node)
      const url = href(/^https?:\/\//i.test(t) ? t : `https://${t}`)
      return url ? `<a href="${esc(url)}" rel="nofollow noopener" target="_blank">${esc(t)}</a>` : esc(t)
    }
    case "Email": {
      const t = textOf(node)
      return `<a href="mailto:${esc(t)}">${esc(t)}</a>`
    }
    case "Mention":
    case "Hashtag":
    case "Cashtag":
    case "BotCommand":
    case "PhoneNumber":
      return `<span class="tg-entity">${esc(textOf(node))}</span>`
    default:
      return Array.isArray(node.content) ? kids(node) : esc(node.text ?? "")
  }
}
