/**
 * What gets translated in a post: the title, the description and the `Text` leaves of the content
 * tree (GET /api/v1/posts/{slug} -> `content`). Code (`Pre`, `Code`), addresses (`Url`, `Email`,
 * `PhoneNumber`), `Mention`, `Hashtag` and `Cashtag` stay as they are, and so do link targets and
 * image URLs: only `text` of a leaf is ever replaced, so the model cannot add a link or change one.
 *
 * Glossary terms ("do not translate") are swapped for tokens like [[T0]] before the text goes to
 * the model and put back afterwards, exactly as the author wrote them.
 */
import type { ContentNode } from "@seomeow/sdk"

const KEEP_SUBTREE = new Set(["Pre", "Code", "Url", "Email", "PhoneNumber", "Mention", "Hashtag", "Cashtag", "Image", "ImageGallery"])
const HAS_LETTER = /\p{L}/u

interface Slot {
  set(text: string): void
  lead: string
  trail: string
}

export interface Segmented {
  /** A deep copy of the tree; `apply` writes translations into it. */
  tree: ContentNode
  /** Trimmed texts to translate, in order. */
  texts: string[]
  apply(translated: string[]): ContentNode
}

function split(raw: string): { lead: string; core: string; trail: string } {
  const lead = /^\s*/.exec(raw)![0]
  const trail = raw.length > lead.length ? /\s*$/.exec(raw)![0] : ""
  return { lead, core: raw.slice(lead.length, raw.length - trail.length), trail }
}

/** Segments of a post content tree. */
export function segmentContent(root: ContentNode | null | undefined): Segmented {
  const tree = structuredClone(root ?? { type: "Root", content: [] }) as ContentNode
  const slots: Slot[] = []
  const texts: string[] = []
  const walk = (n: ContentNode) => {
    if (KEEP_SUBTREE.has(n.type)) return
    if (n.type === "Text" && typeof n.text === "string") {
      const { lead, core, trail } = split(n.text)
      if (HAS_LETTER.test(core)) {
        texts.push(core)
        slots.push({ lead, trail, set: (t) => void (n.text = lead + t + trail) })
      }
      return
    }
    for (const c of n.content ?? []) walk(c)
  }
  walk(tree)
  return {
    tree,
    texts,
    apply(translated) {
      if (translated.length !== slots.length) throw new Error(`expected ${slots.length} segments, got ${translated.length}`)
      translated.forEach((t, i) => slots[i]!.set(t))
      return tree
    },
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export interface Masked {
  texts: string[]
  /** token -> the exact text it replaced */
  tokens: Map<string, string>
}

/** Swaps glossary terms (whole words, any case) for [[T<n>]] tokens. Longer terms first. */
export function maskGlossary(texts: string[], glossary: string[]): Masked {
  const tokens = new Map<string, string>()
  const terms = [...new Set(glossary.map((g) => g.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (terms.length === 0) return { texts: [...texts], tokens }
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "giu")
  let n = 0
  const out = texts.map((t) =>
    t.replace(re, (m) => {
      const token = `[[T${n++}]]`
      tokens.set(token, m)
      return token
    }),
  )
  return { texts: out, tokens }
}

/** Puts glossary terms back. Returns the tokens the model dropped (the text keeps whatever it wrote). */
export function unmaskGlossary(texts: string[], tokens: Map<string, string>): { texts: string[]; lost: string[] } {
  const lost: string[] = []
  const joined = texts.join("\u0000")
  for (const token of tokens.keys()) if (!joined.includes(token)) lost.push(tokens.get(token)!)
  const out = texts.map((t) => t.replace(/\[\[T\d+\]\]/g, (tok) => tokens.get(tok) ?? tok))
  return { texts: out, lost }
}
