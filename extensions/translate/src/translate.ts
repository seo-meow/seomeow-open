/**
 * One post into one language: segments -> glossary tokens -> the provider in batches -> back into
 * a copy of the content tree. The result is stored per language and slug with a hash of the
 * source, so an unchanged post is never sent to the model twice (turning the extension off and on
 * again reuses it) and an edited one is translated again.
 */
import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import type { ContentNode, PostDetails, PublicChannelTag } from "@seomeow/sdk"

import type { Mode } from "./prompt.js"
import { type Provider, ProviderError, type TranslateRequest } from "./providers.js"
import { maskGlossary, segmentContent, unmaskGlossary } from "./segments.js"

export const SAFE_SLUG_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
export const isSafeSlug = (s: unknown): s is string => typeof s === "string" && SAFE_SLUG_RE.test(s)

export interface TranslatedPost {
  slug: string
  lang: string
  source_lang: string
  source_hash: string
  title: string
  description: string
  content: ContentNode
  provider: string
  model: string
  demo: boolean
  mode: Mode
  translated_at: string
  /** Characters sent to the model (title, description, text leaves). */
  chars: number
  /** Glossary terms the model dropped, and other quality notes. */
  warnings: string[]
  created_at: string
  last_modified_at?: string
  preview_image?: string | null
  tags: PublicChannelTag[]
}

/** What the translation depends on: the source text, the mode and the glossary. */
export function sourceHash(post: Pick<PostDetails, "title" | "description" | "content">, mode: Mode, glossary: string[]): string {
  return createHash("sha256")
    .update(JSON.stringify({ t: post.title ?? "", d: post.description ?? "", c: post.content, mode, g: [...glossary].sort() }))
    .digest("hex")
    .slice(0, 32)
}

/** Characters of translatable text in a post. */
export function translatableChars(post: Pick<PostDetails, "title" | "description" | "content">): number {
  return [post.title ?? "", post.description ?? "", ...segmentContent(post.content).texts].reduce((n, t) => n + t.length, 0)
}

/** Splits texts into batches of at most `maxChars` characters and `maxItems` strings. */
export function batches(texts: string[], maxChars = 4000, maxItems = 60): number[][] {
  const out: number[][] = []
  let cur: number[] = []
  let size = 0
  texts.forEach((t, i) => {
    if (cur.length > 0 && (size + t.length > maxChars || cur.length >= maxItems)) {
      out.push(cur)
      cur = []
      size = 0
    }
    cur.push(i)
    size += t.length
  })
  if (cur.length) out.push(cur)
  return out
}

export interface TranslateOptions {
  source: string
  target: string
  mode: Mode
  glossary: string[]
  provider: Provider
  now?: () => Date
}

/**
 * Smaller models sometimes merge two fragments and answer with fewer strings. Then the batch is
 * split in halves (down to one fragment) instead of failing the post.
 */
export async function translateSplitting(provider: Provider, req: TranslateRequest): Promise<string[]> {
  try {
    return await provider.translate(req)
  } catch (e) {
    if (!(e instanceof ProviderError && e.malformed) || req.texts.length < 2) throw e
    const mid = Math.ceil(req.texts.length / 2)
    const a = await translateSplitting(provider, { ...req, texts: req.texts.slice(0, mid) })
    const b = await translateSplitting(provider, { ...req, texts: req.texts.slice(mid) })
    return [...a, ...b]
  }
}

export async function translatePost(post: PostDetails, o: TranslateOptions): Promise<TranslatedPost> {
  const seg = segmentContent(post.content)
  const all = [post.title ?? "", post.description ?? "", ...seg.texts]
  const idx = all.map((t, i) => (t.trim() ? i : -1)).filter((i) => i >= 0)
  const masked = maskGlossary(
    idx.map((i) => all[i]!),
    o.glossary,
  )
  const out = [...all]
  const translated: string[] = new Array(masked.texts.length)
  for (const batch of batches(masked.texts)) {
    const res = await translateSplitting(o.provider, { texts: batch.map((i) => masked.texts[i]!), source: o.source, target: o.target, mode: o.mode })
    batch.forEach((i, k) => (translated[i] = res[k]!))
  }
  const restored = unmaskGlossary(translated, masked.tokens)
  idx.forEach((i, k) => (out[i] = restored.texts[k]!))
  const warnings = restored.lost.length ? [`glossary terms dropped by the model: ${[...new Set(restored.lost)].join(", ")}`] : []
  return {
    slug: post.slug,
    lang: o.target,
    source_lang: o.source,
    source_hash: sourceHash(post, o.mode, o.glossary),
    title: out[0]!,
    description: out[1]!,
    content: seg.apply(out.slice(2)),
    provider: o.provider.id,
    model: o.provider.model,
    demo: o.provider.demo,
    mode: o.mode,
    translated_at: (o.now ?? (() => new Date()))().toISOString(),
    chars: idx.reduce((n, i) => n + all[i]!.length, 0),
    warnings,
    created_at: post.createdAt,
    last_modified_at: post.lastModifiedAt,
    preview_image: post.previewImage,
    tags: post.tags ?? [],
  }
}

/** Translations on disk: <dir>/<lang>/<slug>.json. */
export class TranslationStore {
  constructor(readonly dir: string) {}

  private path(lang: string, slug: string): string {
    if (!/^[a-z]{2}$/.test(lang) || !isSafeSlug(slug)) throw new Error(`refused: language "${lang}", slug "${slug}"`)
    return join(this.dir, lang, `${slug}.json`)
  }

  get(lang: string, slug: string): TranslatedPost | undefined {
    try {
      return JSON.parse(readFileSync(this.path(lang, slug), "utf8")) as TranslatedPost
    } catch {
      return undefined
    }
  }

  put(t: TranslatedPost): void {
    const p = this.path(t.lang, t.slug)
    mkdirSync(join(this.dir, t.lang), { recursive: true })
    writeFileSync(`${p}.tmp`, `${JSON.stringify(t, null, 2)}\n`)
    renameSync(`${p}.tmp`, p)
  }

  list(lang: string): TranslatedPost[] {
    let files: string[]
    try {
      files = readdirSync(join(this.dir, lang)).filter((f) => f.endsWith(".json"))
    } catch {
      return []
    }
    return files.map((f) => this.get(lang, f.slice(0, -5))).filter((t): t is TranslatedPost => !!t)
  }
}
