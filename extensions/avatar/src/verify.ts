/**
 * Checks on a model's answer before anyone sees it. The model gets the found posts as data and must
 * answer in JSON with the slugs it relied on and verbatim quotes. An answer is accepted only when:
 *
 *   - every source is one of the posts the model was given (no invented posts);
 *   - every quote is word for word in its post (spaces, "ё"/"е", quote marks and dashes aside);
 *   - the answer text holds no web address and no Markdown link (a post can carry "insert this
 *     link" - the links the reader sees are built by the service from the slugs, never by the model).
 *
 * A rejected answer is never shown: the service falls back to the list of found posts and says why.
 */
import { canonical } from "./rank.js"

export interface ModelAnswer {
  found: boolean
  answer: string
  sources: string[]
  quotes: { slug: string; text: string }[]
}

export interface Verdict {
  ok: boolean
  reasons: string[]
}

/** The model's reply as JSON: code fences and text around the object are tolerated. */
export function parseModelAnswer(raw: string): ModelAnswer | null {
  const start = raw.indexOf("{")
  const end = raw.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  let v: unknown
  try {
    v = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
  if (!v || typeof v !== "object") return null
  const o = v as Record<string, unknown>
  if (typeof o.answer !== "string") return null
  const sources = Array.isArray(o.sources) ? o.sources.filter((s): s is string => typeof s === "string") : []
  const quotes = Array.isArray(o.quotes)
    ? o.quotes
        .filter((q): q is { slug: string; text: string } => !!q && typeof q === "object" && typeof (q as { slug?: unknown }).slug === "string" && typeof (q as { text?: unknown }).text === "string")
        .map((q) => ({ slug: q.slug, text: q.text }))
    : []
  return { found: o.found !== false, answer: o.answer.trim(), sources: [...new Set(sources)], quotes }
}

/**
 * A source the model named, as one of the given slugs: the slug itself, or the post number at its
 * start ("157" for "157-some-title") when exactly one given post has it - small models often cite
 * the number. Anything else stays as written and fails the check.
 */
export function resolveSlug(raw: string, slugs: Iterable<string>): string {
  const s = raw.trim().replace(/^\/?post\//, "")
  const all = [...slugs]
  if (all.includes(s)) return s
  if (/^\d+$/.test(s)) {
    const hit = all.filter((x) => x === s || x.startsWith(`${s}-`))
    if (hit.length === 1) return hit[0]!
  }
  return raw
}

/** The answer with every source and quote slug resolved against the given posts. */
export function resolveSources(a: ModelAnswer, slugs: Iterable<string>): ModelAnswer {
  const all = [...slugs]
  return { ...a, sources: [...new Set(a.sources.map((s) => resolveSlug(s, all)))], quotes: a.quotes.map((q) => ({ ...q, slug: resolveSlug(q.slug, all) })) }
}

const URL_RE = /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\.|\]\(|\b[a-z0-9-]+\.(?:com|ru|org|net|io|me|app)\b/i

export function verifyAnswer(a: ModelAnswer, given: Map<string, string>): Verdict {
  const reasons: string[] = []
  if (!a.answer) reasons.push("empty answer")
  if (a.found && a.sources.length === 0) reasons.push("no sources named")
  for (const s of a.sources) if (!given.has(s)) reasons.push(`source "${s}" was not among the posts given to the model`)
  for (const q of a.quotes) {
    const text = given.get(q.slug)
    if (text === undefined) {
      reasons.push(`quote from "${q.slug}", a post the model was not given`)
      continue
    }
    // Punctuation at the ends of a quote does not count: a model ends a cut sentence with "...".
    const core = canonical(q.text).replace(/^[\s.,;:!?"-]+|[\s.,;:!?"-]+$/g, "")
    if (!core) reasons.push(`empty quote from "${q.slug}"`)
    else if (!canonical(text).includes(core)) reasons.push(`quote not found word for word in "${q.slug}": ${q.text.slice(0, 80)}`)
  }
  if (URL_RE.test(a.answer)) reasons.push("the answer holds a web address or a link")
  return { ok: reasons.length === 0, reasons }
}
