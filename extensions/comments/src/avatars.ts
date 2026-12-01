/**
 * Commenters' photos. Telegram's photo links on the discussion page are temporary (a new signed
 * URL on every read), so a page that used them would lose its photos. The service downloads each
 * photo once, keeps it under the SHA-256 of its bytes and serves it from its own address
 * (`/avatars/<hash>.<ext>`). The Telegram link itself never reaches HTML, JSON or JSON-LD.
 *
 * Only Telegram's photo CDN is fetched, only images, at most 512 KB each; a photo that fails is
 * simply not shown (the monogram stays).
 */
import { createHash } from "node:crypto"

import type { ShownComment } from "./types.js"

/** Telegram's photo CDN: https://cdn<N>.telesco.pe/file/... (also cdn-telegram.org). */
export const TELEGRAM_PHOTO = /^https:\/\/cdn\d*\.(?:telesco\.pe|cdn-telegram\.org)\/file\/[A-Za-z0-9_\-./%]+$/

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }
const MAX_BYTES = 512 * 1024
const MAX_ENTRIES = 5000

export interface StoredAvatar {
  type: string
  body: Uint8Array
}

export class AvatarStore {
  private readonly byName = new Map<string, StoredAvatar>()
  private readonly bySource = new Map<string, Promise<string | null>>()

  constructor(private readonly options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {}

  /** `<hash>.<ext>` of the photo behind a Telegram link, downloading it once; null when it fails. */
  save(source: string): Promise<string | null> {
    if (!TELEGRAM_PHOTO.test(source)) return Promise.resolve(null)
    const known = this.bySource.get(source)
    if (known) return known
    // The same link asked twice at once (one commenter, several comments) is downloaded once.
    const pending = this.download(source)
    if (this.bySource.size >= MAX_ENTRIES) this.bySource.delete(this.bySource.keys().next().value as string)
    this.bySource.set(source, pending)
    void pending.then((name) => {
      if (name === null) this.bySource.delete(source)
    })
    return pending
  }

  private async download(source: string): Promise<string | null> {
    try {
      const res = await (this.options.fetch ?? fetch)(source, { signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000), redirect: "error" })
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()
      const ext = TYPES[type]
      if (!res.ok || !ext) return null
      const body = new Uint8Array(await res.arrayBuffer())
      if (body.byteLength === 0 || body.byteLength > MAX_BYTES) return null
      const name = `${createHash("sha256").update(body).digest("hex")}.${ext}`
      if (!this.byName.has(name)) {
        if (this.byName.size >= MAX_ENTRIES) this.byName.delete(this.byName.keys().next().value as string)
        this.byName.set(name, { type, body })
      }
      return name
    } catch {
      return null
    }
  }

  get(name: string): StoredAvatar | undefined {
    return /^[0-9a-f]{64}\.(?:jpg|png|webp)$/.test(name) ? this.byName.get(name) : undefined
  }

  entries(): IterableIterator<[string, StoredAvatar]> {
    return this.byName.entries()
  }
}

/**
 * Shown comments with `photoSource` (the Telegram link from moderation) -> `avatar` (our URL,
 * `<base>/avatars/<name>`), `photoSource` removed. Photos load in parallel.
 */
export async function attachAvatars(comments: readonly ShownComment[], store: AvatarStore, base: string): Promise<ShownComment[]> {
  const prefix = `${base.replace(/\/+$/, "")}/avatars/`
  return Promise.all(
    comments.map(async ({ photoSource, ...c }) => {
      const name = photoSource ? await store.save(photoSource) : null
      return name ? { ...c, avatar: `${prefix}${name}` } : c
    }),
  )
}
