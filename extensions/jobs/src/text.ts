/**
 * A post content tree (GET /api/v1/posts/{slug} -> `content`) turned into lines: the text of each
 * line, the bold text it starts with (vacancy digests put the role in bold) and the links on it
 * (TextLink, Url, Email, Mention). Everything the extractor reads comes from here, so every value it
 * finds can be quoted back from the post.
 */
import type { ContentNode } from "@seomeow/sdk"

export interface Link {
  text: string
  href: string
  kind: "url" | "email" | "telegram"
}

export interface Line {
  text: string
  /** Bold text at the start of the line (before any regular text). */
  boldLead: string
  links: Link[]
}

interface Token {
  text: string
  bold: boolean
  link?: Link
}

// "•" is a masked letter (src/redact.ts): a masked contact is still a contact.
const PLAIN_EMAIL = /[A-Za-z0-9._%+•-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

const BLOCKS = new Set(["Paragraph", "Heading", "Blockquote", "Pre", "Block", "Root"])

function textOf(n: ContentNode): string {
  return typeof n.text === "string" ? n.text : (n.content ?? []).map(textOf).join("")
}

export function safeUrl(raw: string): string | null {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`)
    return ["http:", "https:"].includes(u.protocol) ? u.toString() : null
  } catch {
    return null
  }
}

function linkOf(n: ContentNode): Link | undefined {
  const t = textOf(n).trim()
  switch (n.type) {
    case "TextLink":
    case "SeomeowPostLink":
    case "SeomeowChannelLink": {
      const href = typeof n.url === "string" ? safeUrl(n.url) : null
      return href ? { text: t, href, kind: /^https:\/\/t\.me\//.test(href) ? "telegram" : "url" } : undefined
    }
    case "Url": {
      const href = safeUrl(t)
      return href ? { text: t, href, kind: /^https:\/\/t\.me\//.test(href) ? "telegram" : "url" } : undefined
    }
    case "Email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? { text: t, href: `mailto:${t}`, kind: "email" } : undefined
    case "Mention": {
      const user = t.replace(/^@/, "")
      return /^[A-Za-z0-9_•]{4,64}$/.test(user) ? { text: t, href: `https://t.me/${user}`, kind: "telegram" } : undefined
    }
    default:
      return undefined
  }
}

function tokens(n: ContentNode, bold: boolean, out: Token[]): void {
  if (n.type === "Text") {
    // An e-mail written as plain text ("Резюме: hr@company.ru") is a contact too.
    const text = n.text ?? ""
    let last = 0
    for (const m of text.matchAll(PLAIN_EMAIL)) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), bold })
      out.push({ text: m[0], bold, link: { text: m[0], href: `mailto:${m[0]}`, kind: "email" } })
      last = m.index + m[0].length
    }
    if (last < text.length) out.push({ text: text.slice(last), bold })
    return
  }
  const link = linkOf(n)
  if (link) {
    out.push({ text: textOf(n), bold, link })
    return
  }
  if (n.type === "Image" || n.type === "ImageGallery") return
  const b = bold || n.type === "Bold"
  if (BLOCKS.has(n.type) && out.length && !out[out.length - 1]!.text.endsWith("\n")) out.push({ text: "\n", bold: false })
  for (const c of n.content ?? []) tokens(c, b, out)
  if (typeof n.text === "string" && !n.content) out.push({ text: n.text, bold: b })
  if (BLOCKS.has(n.type)) out.push({ text: "\n", bold: false })
}

/** The lines of a post, empty lines dropped, spaces collapsed. */
export function toLines(root: ContentNode | null | undefined): Line[] {
  if (!root) return []
  const toks: Token[] = []
  tokens(root, false, toks)
  const lines: Line[] = []
  let cur: Token[] = []
  const flush = () => {
    const text = cur.map((t) => t.text).join("").replace(/[ \t ]+/g, " ").trim()
    if (text) {
      let boldLead = ""
      for (const t of cur) {
        if (t.bold) boldLead += t.text
        else if (t.text.trim() === "") boldLead += t.text
        else break
      }
      lines.push({ text, boldLead: boldLead.replace(/\s+/g, " ").trim(), links: cur.filter((t) => t.link).map((t) => t.link!) })
    }
    cur = []
  }
  for (const t of toks) {
    const parts = t.text.split("\n")
    parts.forEach((p, i) => {
      if (i > 0) flush()
      if (p) cur.push({ ...t, text: p })
    })
  }
  flush()
  return lines
}

/** Lower case, ё -> е, spaces collapsed: the form quotes are compared in. */
export function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[\s ]+/g, " ").trim()
}

/** Pictographs and other symbols that are not words: stripped from titles and names. */
export function stripEmoji(s: string): string {
  return s
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** `\b` and `\w` that know Cyrillic: in JavaScript both only see [A-Za-z0-9_], so "\bофис\b" never matches. */
const B = "(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))"
export function uni(re: RegExp): RegExp {
  const src = re.source.replaceAll("\\b", B).replaceAll("\\w", "[\\p{L}\\p{N}_]")
  return new RegExp(src, re.flags.includes("u") ? re.flags : `${re.flags}u`)
}
