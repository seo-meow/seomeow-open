/**
 * Local search over the channel's posts: BM25 (k1 1.2, b 0.75) on the stems of text.ts, "any of the
 * words, by relevance" - what the blog's own search does not do today (it needs every word at once
 * and sorts by date). No key, no network, no dependencies; an index of a few hundred posts builds
 * in milliseconds, so it is rebuilt from the saved posts instead of being stored.
 *
 * The title counts twice and the tags once more, so a post titled with the question's words wins.
 * Ties are broken by date (newer first), then by slug, so results are deterministic.
 */
import { clip, normalize, sentences, terms } from "./text.js"

export interface RankDoc {
  slug: string
  title?: string
  text: string
  tags?: string[]
  createdAt: string
}

export interface Hit {
  slug: string
  score: number
  /** Question stems found in the post. */
  matched: string[]
  /** The sentence that holds the most question stems (clipped). */
  snippet: string
}

export class Bm25Index {
  private readonly tf: Map<string, number>[] = []
  private readonly len: number[] = []
  private readonly df = new Map<string, number>()
  private readonly avg: number

  constructor(
    readonly docs: RankDoc[],
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {
    for (const d of docs) {
      const t = [...terms(d.title ?? ""), ...terms(d.title ?? ""), ...terms((d.tags ?? []).join(" ")), ...terms(d.text)]
      const m = new Map<string, number>()
      for (const s of t) m.set(s, (m.get(s) ?? 0) + 1)
      for (const s of m.keys()) this.df.set(s, (this.df.get(s) ?? 0) + 1)
      this.tf.push(m)
      this.len.push(t.length)
    }
    this.avg = this.len.reduce((a, b) => a + b, 0) / Math.max(1, this.len.length)
  }

  idf(stem: string): number {
    const n = this.docs.length
    const df = this.df.get(stem) ?? 0
    return Math.log(1 + (n - df + 0.5) / (df + 0.5))
  }

  search(question: string, k = 8): Hit[] {
    const q = [...new Set(terms(question))]
    if (q.length === 0) return []
    const hits: (Hit & { i: number })[] = []
    this.docs.forEach((d, i) => {
      const tf = this.tf[i]!
      let score = 0
      const matched: string[] = []
      for (const s of q) {
        const f = tf.get(s)
        if (!f) continue
        matched.push(s)
        score += (this.idf(s) * (f * (this.k1 + 1))) / (f + this.k1 * (1 - this.b + (this.b * this.len[i]!) / (this.avg || 1)))
      }
      if (score > 0) hits.push({ i, slug: d.slug, score: Math.round(score * 1000) / 1000, matched, snippet: bestSentence(d, matched) })
    })
    hits.sort((a, b) => b.score - a.score || Date.parse(this.docs[b.i]!.createdAt) - Date.parse(this.docs[a.i]!.createdAt) || a.slug.localeCompare(b.slug))
    return hits.slice(0, k).map(({ i: _i, ...h }) => h)
  }
}

function bestSentence(d: RankDoc, matched: string[]): string {
  const want = new Set(matched)
  let best = ""
  let bestN = -1
  for (const s of sentences(d.text)) {
    const n = new Set(terms(s).filter((t) => want.has(t))).size
    if (n > bestN) {
      best = s
      bestN = n
    }
  }
  return clip(best || d.title || "", 240)
}

/** For quote checks: the same text with spaces, "ё", quote marks and dashes made uniform. */
export function canonical(s: string): string {
  return normalize(s)
    .replace(/[«»„“”"']/g, '"')
    .replace(/[‐-―-]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim()
}
