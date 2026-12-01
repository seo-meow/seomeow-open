/**
 * Offline mode: a made-up blog (demo-blog.seomeow.com) with its public API and CDN, so the whole flow
 * runs with no network. The recordings are containers with real headers (OGG Opus pages, MP4
 * mvhd/tkhd boxes) but no sound: the lengths and the round-video shape are read from them exactly
 * as from a real file, and only the mock engine (or a stubbed one in tests) can "transcribe" them.
 *
 *   12  voice message 1:40 with a two-word caption (the blog hides such a post from search today)
 *   13  video 640x360, 2:05, with text
 *   14  round video 384x384, 0:18, with a caption
 *   15  text post with a photo (image/jpeg: not a recording)
 *   16  voice message 15:00 (longer than the default 10-minute limit)
 */
export const FIXTURE_BLOG = "https://demo-blog.seomeow.com"

/** An OGG Opus file of `sec` seconds: OpusHead page + one last page with the granule position. */
export function oggOpus(sec: number, preSkip = 312): Uint8Array {
  const page = (type: number, granule: bigint, payload: Uint8Array) => {
    const b = new Uint8Array(27 + 1 + payload.length)
    const dv = new DataView(b.buffer)
    b.set([0x4f, 0x67, 0x67, 0x53], 0)
    b[5] = type
    dv.setBigUint64(6, granule, true)
    dv.setUint32(14, 1, true)
    b[26] = 1
    b[27] = payload.length
    b.set(payload, 28)
    return b
  }
  const head = new Uint8Array(19)
  head.set(new TextEncoder().encode("OpusHead"), 0)
  head[8] = 1
  head[9] = 1
  new DataView(head.buffer).setUint16(10, preSkip, true)
  new DataView(head.buffer).setUint32(12, 48000, true)
  const first = page(2, 0n, head)
  const last = page(4, BigInt(Math.round(sec * 48000) + preSkip), new Uint8Array([0]))
  const out = new Uint8Array(first.length + last.length)
  out.set(first, 0)
  out.set(last, first.length)
  return out
}

/** An MP4 of `sec` seconds whose video track is `w` x `h`: ftyp + moov(mvhd, trak(tkhd)). */
export function mp4(sec: number, w: number, h: number): Uint8Array {
  const box = (type: string, body: Uint8Array) => {
    const b = new Uint8Array(8 + body.length)
    new DataView(b.buffer).setUint32(0, b.length)
    b.set(new TextEncoder().encode(type), 4)
    b.set(body, 8)
    return b
  }
  const mvhd = new Uint8Array(100)
  new DataView(mvhd.buffer).setUint32(12, 1000)
  new DataView(mvhd.buffer).setUint32(16, Math.round(sec * 1000))
  const tkhd = new Uint8Array(84)
  new DataView(tkhd.buffer).setUint32(76, w * 65536)
  new DataView(tkhd.buffer).setUint32(80, h * 65536)
  const moov = box("moov", concat([box("mvhd", mvhd), box("trak", box("tkhd", tkhd))]))
  return concat([box("ftyp", new TextEncoder().encode("isom\0\0\0\0isom")), moov])
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

interface FixturePost {
  n: number
  slug: string
  title: string
  text: string
  createdAt: string
  media?: { type: string; bytes: Uint8Array }
}

export const FIXTURE_POSTS: FixturePost[] = [
  { n: 16, slug: "16-dlinnyy-efir", title: "Длинный эфир", text: "Длинный эфир", createdAt: "2026-11-24T09:00:00Z", media: { type: "audio/ogg", bytes: oggOpus(900) } },
  { n: 15, slug: "15-foto-s-vystavki", title: "Фото с выставки", text: "Фото с выставки и пара мыслей о том, что увидел.", createdAt: "2026-11-23T09:00:00Z", media: { type: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) } },
  { n: 14, slug: "14-utro", title: "Утро", text: "Утро", createdAt: "2026-11-22T09:00:00Z", media: { type: "video/mp4", bytes: mp4(18, 384, 384) } },
  { n: 13, slug: "13-kak-my-zapuskali-produkt", title: "Как мы запускали продукт", text: "Как мы запускали продукт: видео с разбором первых трёх месяцев.", createdAt: "2026-11-21T09:00:00Z", media: { type: "video/mp4", bytes: mp4(125, 640, 360) } },
  { n: 12, slug: "12-mysli-vslukh", title: "Мысли вслух", text: "Мысли вслух", createdAt: "2026-11-20T09:00:00Z", media: { type: "audio/ogg", bytes: oggOpus(100) } },
]

export interface FixtureOptions {
  calls?: string[]
  /** Path -> status to answer instead (e.g. "/cdn/m/12": 500). */
  fail?: Record<string, number>
  /** Path -> Location: the CDN answers 302 there. */
  redirect?: Record<string, string>
  /** Extra posts, newest first, put before the fixed ones. */
  extra?: FixturePost[]
}

export function fixtureBlogFetch(opts: FixtureOptions = {}): typeof fetch {
  const host = new URL(FIXTURE_BLOG).host
  const posts = [...(opts.extra ?? []), ...FIXTURE_POSTS]
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
    const range = new Headers(init?.headers).get("range")
    opts.calls?.push(`${range ? "RANGE " : ""}${url.pathname}${url.search}`)
    if (url.host !== host) throw new Error(`offline mode: unexpected request to ${url.host}`)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    const failStatus = opts.fail?.[url.pathname]
    if (failStatus) return json({ title: "Error", status: failStatus }, failStatus)
    const loc = opts.redirect?.[url.pathname]
    if (loc) return new Response(null, { status: 302, headers: { location: loc } })
    const p = url.pathname
    if (p === "/api/v1/channel")
      return json({ id: "c1", name: "Демо-блог", tgLink: "https://t.me/demo_blog", tgChannelId: 1, tgChannelName: "demo_blog", baseLink: FIXTURE_BLOG, subscribers: 10 })
    if (p === "/api/v1/posts") {
      const page = Number(url.searchParams.get("page") ?? 0)
      const size = Number(url.searchParams.get("size") ?? 20)
      const slice = posts.slice(page * size, page * size + size)
      return json({
        posts: slice.map((x) => ({ id: `p${x.n}`, slug: x.slug, title: x.title, summary: x.text, lastModifiedAt: x.createdAt, tags: [] })),
        nextPage: (page + 1) * size < posts.length ? page + 1 : null,
        totalPosts: posts.length,
      })
    }
    const res = /^\/api\/v1\/posts\/([^/]+)\/resources$/.exec(p)
    if (res) {
      const x = posts.find((q) => q.slug === decodeURIComponent(res[1]!))
      return x ? json({ resources: x.media ? [{ id: String(x.n), alt: null, type: "ImageResource" }] : [] }) : json({ status: 404 }, 404)
    }
    const one = /^\/api\/v1\/posts\/([^/]+)$/.exec(p)
    if (one) {
      const x = posts.find((q) => q.slug === decodeURIComponent(one[1]!))
      if (!x) return json({ status: 404 }, 404)
      return json({
        id: `p${x.n}`,
        channelId: "c1",
        slug: x.slug,
        createdAt: x.createdAt,
        title: x.title,
        description: x.text,
        content: { type: "Block", content: [{ type: "Paragraph", content: [{ type: "Text", text: x.text }] }] },
        isShort: x.text.length < 150,
        isFeatured: false,
        readTime: 1,
        moderation: [],
        tags: [],
      })
    }
    const cdn = /^\/cdn\/m\/(\d+)$/.exec(p)
    if (cdn) {
      const x = posts.find((q) => q.n === Number(cdn[1]))
      if (!x?.media) return json({ status: 404 }, 404)
      const { type, bytes } = x.media
      if (range === "bytes=0-0") return new Response(bytes.slice(0, 1), { status: 206, headers: { "content-type": type, "content-range": `bytes 0-0/${bytes.length}`, "content-length": "1" } })
      return new Response(bytes.slice(), { status: 200, headers: { "content-type": type, "content-length": String(bytes.length) } })
    }
    return json({ status: 404 }, 404)
  }) as typeof fetch
}
