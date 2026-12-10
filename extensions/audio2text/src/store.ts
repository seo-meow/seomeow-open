/**
 * Stored transcripts, one JSON file per message number and blog host. A transcript is made once:
 * the next run reuses it while the file size is the same (a replaced file has another size), so
 * re-enabling or rebuilding never calls the engine again.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import type { MediaKind } from "./media.js"
import type { Segment } from "./stt.js"

export interface TranscriptRecord {
  number: number
  slug: string
  postId: string
  postUrl: string
  title: string
  createdAt: string
  kind: MediaKind
  contentType: string
  size: number
  durationSec: number
  mediaUrl: string
  /** Video only: the preview frame the blog CDN serves at /cdn/m/<number>/p.jpg. */
  thumbnailUrl?: string
  language?: string
  provider: string
  model: string
  /** True when the text came from the mock: it is not a transcript and never goes into JSON-LD. */
  demo: boolean
  text: string
  segments: Segment[]
  transcribedAt: string
  /** The owner hid this post's transcript (`hide <slug>`): kept, not shown. */
  hidden?: boolean
}

export class TranscriptStore {
  constructor(readonly dir: string) {}

  private file(host: string, n: number): string {
    if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new Error(`bad host ${host}`)
    return join(this.dir, host.replace(":", "_"), `${n}.json`)
  }

  get(host: string, n: number): TranscriptRecord | null {
    try {
      return JSON.parse(readFileSync(this.file(host, n), "utf8")) as TranscriptRecord
    } catch {
      return null
    }
  }

  put(host: string, rec: TranscriptRecord): void {
    const f = this.file(host, rec.number)
    mkdirSync(join(f, ".."), { recursive: true })
    writeFileSync(`${f}.tmp`, `${JSON.stringify(rec, null, 2)}\n`, { mode: 0o600 })
    renameSync(`${f}.tmp`, f)
  }

  list(host: string): TranscriptRecord[] {
    const d = join(this.dir, host.replace(":", "_"))
    let names: string[]
    try {
      names = readdirSync(d).filter((n) => /^\d+\.json$/.test(n))
    } catch {
      return []
    }
    return names
      .map((n) => this.get(host, Number(n.slice(0, -5))))
      .filter((r): r is TranscriptRecord => !!r)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.number - a.number)
  }

  bySlug(host: string, slug: string): TranscriptRecord[] {
    return this.list(host).filter((r) => r.slug === slug)
  }

  setHidden(host: string, slug: string, hidden: boolean): number {
    const recs = this.bySlug(host, slug)
    for (const r of recs) this.put(host, { ...r, hidden })
    return recs.length
  }

  /** Blog hosts that have stored transcripts (from the records, so a port survives). */
  hosts(): { host: string; origin: string }[] {
    let dirs: string[]
    try {
      dirs = readdirSync(this.dir)
    } catch {
      return []
    }
    const out: { host: string; origin: string }[] = []
    for (const d of dirs.sort()) {
      const guess = d.replace(/_(\d+)$/, ":$1")
      if (!/^[a-z0-9.-]+(:\d+)?$/i.test(guess)) continue
      const rec = this.list(guess)[0]
      if (!rec) continue
      try {
        const u = new URL(rec.mediaUrl)
        out.push({ host: u.host, origin: u.origin })
      } catch {
        out.push({ host: guess, origin: `https://${guess}` })
      }
    }
    return out
  }

  forget(): void {
    rmSync(this.dir, { recursive: true, force: true })
  }
}
