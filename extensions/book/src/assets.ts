/**
 * Images for the book: only from the blog's own CDN (`/cdn/...` on the blog host), never from an
 * address found in a post, so a post cannot make the builder fetch an internal or foreign URL. The
 * type comes from the first bytes, not the name; only the types every EPUB reader must show
 * (JPEG, PNG, GIF, WebP: "Core media types", W3C EPUB 3.3). Size and count are capped.
 */
export interface BookImage {
  /** Path inside the book, e.g. "images/img-003.jpg". */
  href: string
  mediaType: string
  data: Buffer
  source: string
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" }

export function sniffImage(b: Uint8Array): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg"
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png"
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif"
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp"
  return null
}

/** The absolute URL of a CDN path on the blog host, or null for anything else. */
export function cdnUrl(blog: string, raw: string): string | null {
  const base = new URL(blog)
  let u: URL
  try {
    u = new URL(raw, `${base.origin}/`)
  } catch {
    return null
  }
  if (u.origin !== base.origin) return null
  if (!u.pathname.startsWith("/cdn/") || u.pathname.includes("..")) return null
  return u.toString()
}

export interface ImageFetcherOptions {
  blog: string
  fetch: typeof fetch
  maxBytes?: number
  maxImages?: number
  /** Prefix of the stored name (avatar, img). */
  prefix?: string
}

export class ImageFetcher {
  readonly images: BookImage[] = []
  readonly skipped: { source: string; reason: string }[] = []
  private readonly bySource = new Map<string, BookImage | null>()

  constructor(private readonly o: ImageFetcherOptions) {}

  async get(raw: string, name?: string): Promise<BookImage | null> {
    const url = cdnUrl(this.o.blog, raw)
    if (!url) {
      this.skipped.push({ source: raw, reason: "not on the blog's CDN" })
      return null
    }
    if (this.bySource.has(url)) return this.bySource.get(url)!
    if (!name && this.images.filter((i) => i.href.startsWith("images/img-")).length >= (this.o.maxImages ?? 300)) {
      this.skipped.push({ source: raw, reason: "image limit reached" })
      this.bySource.set(url, null)
      return null
    }
    let img: BookImage | null = null
    try {
      const res = await this.o.fetch(url, { signal: AbortSignal.timeout(20_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = Buffer.from(await res.arrayBuffer())
      if (data.length > (this.o.maxBytes ?? 8 * 1024 * 1024)) throw new Error("larger than the limit")
      const type = sniffImage(data)
      if (!type) throw new Error("not a JPEG, PNG, GIF or WebP")
      const n = this.images.filter((i) => i.href.startsWith("images/img-")).length + 1
      img = { href: `images/${name ?? `img-${String(n).padStart(3, "0")}`}.${EXT[type]}`, mediaType: type, data, source: url }
      this.images.push(img)
    } catch (e) {
      this.skipped.push({ source: raw, reason: (e as Error).message })
    }
    this.bySource.set(url, img)
    return img
  }
}
