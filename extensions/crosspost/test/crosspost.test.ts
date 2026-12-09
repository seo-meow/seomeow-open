import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { adapter, facets, hash, type Env } from "../src/adapters.js"
import { fixture, main } from "../src/cli.js"
import { demoHtml, buildCrosspostDemo, ORDER } from "../src/demo.js"
import { count, format, fromApi, PLATFORM_IDS, PLATFORMS, SHORT, VARIANTS, type Platform, type Post } from "../src/format.js"
import { crosspost, DEFAULT_STATE, journalKey, planOptions, publishTime, readPosts, reconcile, scheduleFor } from "../src/service.js"
vi.mock("../../site-sync/src/blogfetch.js", async (original) => ({ ...await original<typeof import("../../site-sync/src/blogfetch.js")>(), guardedFetch: (f: typeof fetch) => f }))
const dirs: string[] = []
const temp = () => { const dir = mkdtempSync(join(tmpdir(), "crosspost-test-")); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks() })
const json = (v: unknown, status = 200, headers?: Record<string, string>) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", ...headers } })
const post: Post = { id: "p1", url: "https://sample.seomeow.com/post/1", title: "Пост", text: "Полезный текст #тест https://seomeow.com", images: [], createdAt: "2026-12-01T10:00:00Z" }
const credentials: Env = { BLUESKY_HANDLE: "author.bsky.social", BLUESKY_APP_PASSWORD: "mock-secret", MASTODON_SERVER: "https://mastodon.social", MASTODON_ACCOUNT: "author", MASTODON_TOKEN: "mock-secret", THREADS_USER_ID: "123", THREADS_TOKEN: "mock-secret", LINKEDIN_PERSON_URN: "urn:li:person:author", LINKEDIN_TOKEN: "mock-secret", FACEBOOK_PAGE_ID: "456", FACEBOOK_PAGE_TOKEN: "mock-secret" }
function apiMock() {
  let sequence = 0
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input); sequence++
    if (url.includes("/cdn/")) return new Response(new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]), { headers: { "content-type": "image/png" } })
    if (url.endsWith("createSession")) return json({ did: "did:plc:author", accessJwt: "mock-session" })
    if (url.endsWith("createRecord")) return json({ uri: `at://did:plc:author/app.bsky.feed.post/${sequence}`, cid: `cid${sequence}` })
    if (url.endsWith("uploadBlob")) return json({ blob: { $type: "blob", ref: { $link: "cid-image" }, mimeType: "image/png", size: 12 } })
    if (url.endsWith("/api/v2/media")) return json({ id: `m${sequence}`, url: "https://mastodon.social/image.png" })
    if (url.endsWith("/api/v1/statuses")) return json({ id: `s${sequence}` })
    if (url.includes("fields=status")) return json({ status: "FINISHED" })
    if (url.includes("/threads")) return json({ id: String(sequence) })
    if (url.includes("registerUpload")) return json({ value: { asset: "urn:li:digitalmediaAsset:image", uploadMechanism: { "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": { uploadUrl: "https://upload.linkedin.com/image" } } } })
    if (url.includes("upload.linkedin.com")) return new Response(null, { status: 201 })
    if (url.endsWith("/ugcPosts")) return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:post" } })
    if (url.includes("graph.facebook.com")) return json({ id: "photo", post_id: "456_post" })
    throw new Error(`Unexpected mocked request: ${url} ${init?.method}`)
  }) as unknown as ReturnType<typeof vi.fn<typeof fetch>>
}

describe("formatters", () => {
  it("splits threads at sentence ends, not mid-phrase", () => {
    const sentences = Array.from({ length: 12 }, (_, i) => `Предложение номер ${i + 1} про продукт и его характеристики, без лишних слов.`)
    const plan = format({ ...post, text: sentences.join(" ") }, "bluesky")
    expect(plan.parts.length).toBeGreaterThan(1)
    for (const part of plan.parts) expect(part.split("\n\n(")[0]).toMatch(/[.!?…]$/)
  })
  it.each(PLATFORM_IDS)("%s preserves text, links, tags and original", platform => {
    const p = format(post, platform)
    expect(p.parts[0]).toContain(post.text)
    expect(p.parts.at(-1)).toContain(post.url)
    expect(p.mode).toBe(PLATFORMS[platform].auto ? "auto" : "manual")
    expect(p.counts.every(n => n <= p.limit)).toBe(true)
  })
  it.each(PLATFORM_IDS)("%s respects limits on long Cyrillic, combining and astral text", platform => {
    const p = format({ ...post, text: "Подробный материал и пример e\u0301 \u{1f600}. ".repeat(300), images: Array.from({ length: 12 }, (_, i) => ({ url: `https://sample.seomeow.com/cdn/${i}.png`, alt: "Картинка" })) }, platform)
    expect(p.parts.every(s => count(s, platform) <= p.limit)).toBe(true)
    if (platform === "bluesky") expect(p.parts.every(s => Buffer.byteLength(s) <= 3000)).toBe(true)
    expect(p.parts.join("\n")).toContain("Читать полностью")
    expect(p.images).toHaveLength(PLATFORMS[platform].images)
    expect(p.warnings.join(" ")).toContain("остальные в оригинале")
    if (!PLATFORMS[platform].thread) expect(p.parts).toHaveLength(1)
    else expect(p.parts.length).toBeGreaterThan(1)
  })
  it("Bluesky also enforces its UTF-8 byte limit for combining text", () => {
    const result = format({ ...post, text: ("a" + "\u0301".repeat(10) + " ").repeat(250) }, "bluesky")
    expect(result.parts.length).toBeGreaterThan(1)
    expect(result.parts.every(s => Buffer.byteLength(s) <= 3000)).toBe(true)
  })
  it("keeps links whole when a thread wraps near a URL", () => {
    const link = "https://seomeow.com/docs/some-long-path"
    const result = format({ ...post, text: `Первая строка. ${link} `.repeat(20) }, "bluesky")
    for (const p of result.parts) for (const url of p.match(/https?:\/\/[^\s]+/g) ?? []) expect([link, post.url]).toContain(url)
  })
  it("counts graphemes, weighted links and emoji bytes", () => {
    expect(count("e\u0301", "bluesky")).toBe(1)
    expect(count("\u{1f600}", "threads")).toBe(4)
    expect(count("https://seomeow.com/a/very/long/url", "x")).toBe(23)
    expect(count("中文", "x")).toBe(4)
  })
  it("flattens real API blocks, keeps signed links and only original CDN images", () => {
    const saved = JSON.parse(readFileSync(new URL("../demo/post.json", import.meta.url), "utf8"))
    const p = fromApi({ ...saved.post, content: { type: "Root", content: [{ type: "Paragraph", content: [{ type: "Bold", content: [{ type: "Text", text: "Заголовок" }] }, { type: "TextLink", url: "https://seomeow.com", content: [{ type: "Text", text: "ссылка" }] }] }, { type: "Image", url: "/cdn/one.png" }, { type: "Image", url: "https://other.invalid/image.png" }] } }, saved.blog)
    expect(p.text).toContain("Заголовокссылка (https://seomeow.com)")
    expect(p.images).toHaveLength(1)
    expect(p.url).toContain("/post/111-")
  })
  it("facets use byte indices for Cyrillic and tags", () => {
    const text = "Привет #тест https://seomeow.com"
    const result = facets(text) as { index: { byteStart: number; byteEnd: number }; features: unknown[] }[]
    expect(result).toHaveLength(2)
    expect(Buffer.from(text).subarray(result[0]!.index.byteStart, result[0]!.index.byteEnd).toString()).toBe("#тест")
    expect(result[0]!.features).toEqual([{ $type: "app.bsky.richtext.facet#tag", tag: "тест" }])
  })
})

describe("sending guards and journal", () => {
  it("dry-run never touches network, journal or tokens", async () => {
    const state = join(temp(), "no-state")
    const network = vi.fn(() => { throw new Error("must not call") }) as typeof fetch
    const result = await crosspost({ ...post, images: [{ url: "https://sample.seomeow.com/cdn/image.png", alt: "Тест" }] }, PLATFORM_IDS, { fetch: network, stateDir: state, env: credentials })
    expect(network).not.toHaveBeenCalled()
    expect(existsSync(state)).toBe(false)
    expect(result.filter(r => r.status === "dry-run")).toHaveLength(5)
    expect(result.filter(r => r.status === "manual")).toHaveLength(6)
  })
  it("manual platforms cannot send even with publish and tokens", async () => {
    const network = apiMock()
    const targets = PLATFORM_IDS.filter(p => !PLATFORMS[p].auto)
    const result = await crosspost(post, targets, { publish: true, env: credentials, fetch: network, stateDir: temp() })
    expect(result.every(r => r.status === "manual")).toBe(true)
    expect(network).not.toHaveBeenCalled()
    expect(() => adapter("x", credentials)).toThrow("Manual platform")
  })
  it("preflights all target credentials before sending", async () => {
    const network = apiMock()
    await expect(crosspost(post, ["bluesky", "threads"], { publish: true, env: { BLUESKY_HANDLE: "author", BLUESKY_APP_PASSWORD: "fake" }, fetch: network, stateDir: temp() })).rejects.toThrow("THREADS_USER_ID")
    expect(network).not.toHaveBeenCalled()
  })
  it.each(["bluesky", "mastodon", "threads", "linkedin", "facebook"] as Platform[])("%s sends once and skips even a changed post", async platform => {
    const network = apiMock(); const state = temp()
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    expect((await crosspost(post, [platform], o))[0]!.status).toBe("sent")
    const calls = network.mock.calls.length
    expect((await crosspost({ ...post, text: "Изменено" }, [platform], o))[0]!.status).toBe("already-sent")
    expect(network).toHaveBeenCalledTimes(calls)
    expect(readFileSync(join(state, "journal.json"), "utf8")).not.toContain("mock-secret")
  })
  it("keys journal by destination account", async () => {
    const network = apiMock(); const state = temp()
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    await crosspost(post, ["threads"], o)
    expect((await crosspost(post, ["threads"], { ...o, env: { ...credentials, THREADS_USER_ID: "999" } }))[0]!.status).toBe("sent")
  })
  it.each(["bluesky", "mastodon", "threads"] as Platform[])("%s replies to prior thread parts", async platform => {
    const network = apiMock()
    await crosspost({ ...post, text: "Содержательный текст. ".repeat(70) }, [platform], { publish: true, env: credentials, fetch: network, stateDir: temp() })
    const calls = network.mock.calls.filter(([url]) => platform === "bluesky" ? String(url).endsWith("createRecord") : platform === "mastodon" ? String(url).endsWith("statuses") : String(url).endsWith("/threads"))
    expect(calls.length).toBeGreaterThan(1)
    const first = JSON.parse(calls[0]![1]!.body as string)
    const second = JSON.parse(calls[1]![1]!.body as string)
    if (platform === "bluesky") { expect(first.rkey).toBeUndefined(); expect(first.record.reply).toBeUndefined(); expect(second.record.reply.root).toEqual(second.record.reply.parent); expect(second.record.reply.parent.cid).toBeTruthy() }
    if (platform === "mastodon") { expect(first.in_reply_to_id).toBeUndefined(); expect(second.in_reply_to_id).toBeTruthy() }
    if (platform === "threads") { expect(first.reply_to_id).toBeUndefined(); expect(second.reply_to_id).toBeTruthy() }
  })
  it("uncertain response is persisted and never retried automatically", async () => {
    const state = temp(); const base = apiMock()
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { if (String(input).endsWith("threads_publish")) throw new Error("secret-provider-error"); return base(input, init) }) as typeof fetch
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    await expect(crosspost(post, ["threads"], o)).rejects.toThrow("Provider request failed")
    const calls = (network as unknown as { mock: { calls: unknown[] } }).mock.calls.length
    await expect(crosspost(post, ["threads"], o)).rejects.toThrow("uncertain delivery")
    expect(network).toHaveBeenCalledTimes(calls)
    expect(existsSync(join(state, "publish.lock"))).toBe(false)
  })
  it("does not leak provider errors or retry rate limits", async () => {
    const state = temp()
    const network = vi.fn(async () => json({ error: "mock-secret" }, 429)) as typeof fetch
    await expect(crosspost(post, ["facebook"], { publish: true, env: credentials, fetch: network, stateDir: state })).rejects.toThrow("Provider HTTP 429")
    expect(network).toHaveBeenCalledTimes(1)
  })
  it("missing IDs leave an uncertain journal", async () => {
    const state = temp()
    const network = vi.fn(async () => json({})) as typeof fetch
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    await expect(crosspost(post, ["facebook"], o)).rejects.toThrow("no publication ID")
    await expect(crosspost(post, ["facebook"], o)).rejects.toThrow("uncertain delivery")
    expect(network).toHaveBeenCalledTimes(1)
  })
  it("refuses a second sender and a corrupt journal", async () => {
    const state = temp(); const network = apiMock()
    mkdirSync(join(state, "publish.lock"))
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    await expect(crosspost(post, ["facebook"], o)).rejects.toThrow("locked")
    rmSync(join(state, "publish.lock"), { recursive: true })
    writeFileSync(join(state, "journal.json"), "[]")
    await expect(crosspost(post, ["facebook"], o)).rejects.toThrow("Invalid journal")
    expect(network).not.toHaveBeenCalled()
  })
  it("rejects edited unfinished threads", async () => {
    const state = temp(); const network = apiMock()
    const key = journalKey(post, "threads", "123")
    writeFileSync(join(state, "journal.json"), JSON.stringify({ [key]: { digest: "old", receipts: [{ id: "one" }], pending: false, done: false } }))
    await expect(crosspost(post, ["threads"], { publish: true, env: credentials, fetch: network, stateDir: state })).rejects.toThrow("post changed")
    expect(network).not.toHaveBeenCalled()
  })
  it("rejects images outside source CDN before any network call", async () => {
    const network = apiMock()
    await expect(crosspost({ ...post, images: [{ url: "https://localhost/a.png", alt: "Тест" }] }, ["threads"], { publish: true, env: credentials, fetch: network, stateDir: temp() })).rejects.toThrow("source blog CDN")
    expect(network).not.toHaveBeenCalled()
  })
})

describe("adapter media contracts", () => {
  const image = { url: "https://sample.seomeow.com/cdn/photo.png", alt: "Текст alt" }
  // Avoid DNS in tests, while retaining the actual downloader's type and byte-limit checks.
  it.each(["bluesky", "mastodon", "linkedin"] as Platform[])("%s uploads image bytes and references the result", async platform => {
    const network = apiMock()
    await crosspost({ ...post, images: [image] }, [platform], { publish: true, env: credentials, fetch: network, stateDir: temp() })
    const urls = network.mock.calls.map(([url]) => String(url))
    expect(urls).toContain(image.url)
    if (platform === "bluesky") {
      const call = network.mock.calls.find(([url]) => String(url).endsWith("createRecord"))!
      expect(JSON.parse(call[1]!.body as string).record.embed.images[0].alt).toBe(image.alt)
    }
    if (platform === "mastodon") {
      const call = network.mock.calls.find(([url]) => String(url).endsWith("/api/v1/statuses"))!
      expect(JSON.parse(call[1]!.body as string).media_ids).toHaveLength(1)
    }
    if (platform === "linkedin") {
      expect(urls).toContain("https://upload.linkedin.com/image")
      const call = network.mock.calls.find(([url]) => String(url).endsWith("/ugcPosts"))!
      expect(JSON.parse(call[1]!.body as string).specificContent["com.linkedin.ugc.ShareContent"].shareMediaCategory).toBe("IMAGE")
    }
  })
  it("refuses an unsafe LinkedIn upload destination", async () => {
    const base = apiMock()
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes("registerUpload") ? json({ value: { asset: "asset", uploadMechanism: { "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": { uploadUrl: "https://evil.invalid/upload" } } } }) : base(input, init)) as typeof fetch
    await expect(crosspost({ ...post, images: [image] }, ["linkedin"], { publish: true, env: credentials, fetch: network, stateDir: temp() })).rejects.toThrow("Unexpected LinkedIn upload host")
    expect(base.mock.calls.some(([url]) => String(url).includes("evil.invalid"))).toBe(false)
  })
  it.each(["threads", "facebook"] as Platform[])("%s sends the first public image URL", async platform => {
    const network = apiMock()
    await crosspost({ ...post, images: [image] }, [platform], { publish: true, env: credentials, fetch: network, stateDir: temp() })
    const body = JSON.parse(network.mock.calls[0]![1]!.body as string)
    if (platform === "threads") { expect(body.media_type).toBe("IMAGE"); expect(body.image_url).toBe(image.url) }
    else { expect(body.url).toBe(image.url); expect(body.caption).toContain(post.text) }
  })
})

describe("CLI, source and demo", () => {
  it("CLI defaults to an offline dry-run and refuses demo publication", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No network"))
    const lines: string[] = []
    expect(await main([], {}, s => lines.push(s))).toBe(0)
    expect(JSON.parse(lines[0]!).publish).toBe(false)
    expect(network).not.toHaveBeenCalled()
    expect(await main(["demo", "--publish"], credentials, () => {})).toBe(1)
    expect(await main(["sync", "--blog", "sample"], {}, () => {})).toBe(1)
    expect(await main(["sync", "--unknown"], {}, () => {})).toBe(1)
  })
  it("walks all API pages, filters moderation, noindex and old posts, sorts oldest first", async () => {
    const saved = JSON.parse(readFileSync(new URL("../demo/post.json", import.meta.url), "utf8")).post
    const data: Record<string, unknown> = {
      "/api/v1/posts?page=0&size=50": { posts: [{ slug: "new" }, { slug: "ad" }], nextPage: 1 },
      "/api/v1/posts?page=1&size=50": { posts: [{ slug: "earlier" }, { slug: "hidden" }, { slug: "old" }], nextPage: null },
      "/api/v1/posts/new": { ...saved, slug: "new", createdAt: "2026-12-03T10:00:00Z" },
      "/api/v1/posts/earlier": { ...saved, slug: "earlier", createdAt: "2026-12-02T10:00:00Z" },
      "/api/v1/posts/ad": { ...saved, createdAt: "2026-12-03T10:00:00Z", moderation: [{ type: "ADS" }] },
      "/api/v1/posts/hidden": { ...saved, createdAt: "2026-12-03T10:00:00Z", indexOverride: "NOINDEX" },
      "/api/v1/posts/old": { ...saved, createdAt: "2026-11-03T10:00:00Z" },
    }
    const network = vi.fn(async (input: RequestInfo | URL) => {
      const u = new URL(String(input)); const d = data[u.pathname + u.search]
      if (!d) throw new Error("Unexpected request")
      return json(d)
    }) as typeof fetch
    const posts = await readPosts("sample", "2026-12-01T00:00:00Z", network)
    expect(posts.map(p => p.url)).toEqual(["https://sample.seomeow.com/post/earlier", "https://sample.seomeow.com/post/new"])
    expect(network).toHaveBeenCalledTimes(7)
  })
  it("stops a bad or truncated pagination before publishing", async () => {
    const bad = vi.fn(async () => json({ posts: [], nextPage: 0 })) as typeof fetch
    await expect(readPosts("sample", "2026-12-01T00:00:00Z", bad)).rejects.toThrow("pagination")
    let page = 0
    const endless = vi.fn(async () => json({ posts: [], nextPage: ++page })) as typeof fetch
    await expect(readPosts("sample", "2026-12-01T00:00:00Z", endless)).rejects.toThrow("1000 new posts")
    expect(endless).toHaveBeenCalledTimes(20)
  })
  it("fixture is the real neutral post with source and no adjacent posts", () => {
    const saved = JSON.parse(readFileSync(new URL("../demo/post.json", import.meta.url), "utf8"))
    expect(saved.source).toContain("alexandr-palchikov.seomeow.com/api/v1/posts/111-")
    expect(saved.post.nextPost).toBeUndefined()
    expect(fixture().text).toContain("Купил себе CO2 прибор год назад.")
    expect(fixture().images).toHaveLength(1)
    expect(existsSync(new URL(`../demo/${saved.image.file}`, import.meta.url))).toBe(true)
  })
  it("demo shows 11 real logos with results, the Bluesky thread and no external assets", () => {
    const html = demoHtml()
    expect(html).toContain('../../#/ext/crosspost?open=setup')
    expect(html).not.toMatch(/<(script|img|link|iframe)[^>]+(src|href)="(https?:)?\/\//)
    expect(html).not.toMatch(/url\((https?:)?\/\//)
    expect(html).toContain('role="tablist"')
    const tiles = [...html.matchAll(/<button type="button" role="tab"[^>]*data-platform="(\w+)">([\s\S]*?)<\/button>/g)]
    expect(tiles.map(t => t[1])).toEqual(ORDER)
    expect(new Set(ORDER)).toEqual(new Set(PLATFORM_IDS))
    for (const [, p, inner] of tiles) {
      expect(inner).toContain(`role="img" aria-label="${PLATFORMS[p as Platform].name}"`)
      expect(inner).toContain(`<use href="#logo-${p}"/>`)
      expect(html).toContain(`<symbol id="logo-${p}"`)
      expect(inner).toContain(PLATFORMS[p as Platform].auto ? '<span class="mark ok">сам</span>' : '<span class="mark paste">вставь</span>')
    }
    expect(tiles.filter(t => t[2]!.includes(">сам<"))).toHaveLength(5)
    expect(tiles.filter(t => t[2]!.includes(">вставь<"))).toHaveLength(6)
    for (const p of PLATFORM_IDS) expect(html).toContain(`id="preview-${p}"`)
    const bluesky = html.slice(html.indexOf('id="preview-bluesky"'), html.indexOf('id="preview-mastodon"'))
    const parts = format(fixture(), "bluesky").parts
    expect(parts.length).toBeGreaterThan(3)
    expect(bluesky).toContain(`aria-label="Тред из ${parts.length} постов"`)
    expect(bluesky.match(/<li class="post"/g)!.length).toBeGreaterThanOrEqual(parts.length)
    expect(bluesky).toContain(`ещё ${parts.length - 3} постов в треде`)
    expect(bluesky).toContain('src="p111.jpg"')
    const vk = html.slice(html.indexOf('id="preview-vk"'), html.indexOf('id="preview-max"'))
    expect(vk).toContain("data-copy")
    expect(vk).toContain('href="https://vk.com"')
    expect(vk).toContain(PLATFORMS.vk.reason)
    expect(html).not.toMatch(/графем ·|Свой app password<\/p>|Что учтено/)
  })
  it("demo plan data comes from format() for every variant", () => {
    const html = demoHtml()
    const data = JSON.parse(/<script type="application\/json" id="plans">([\s\S]*?)<\/script>/.exec(html)![1]!)
    for (const p of PLATFORM_IDS) for (const v of VARIANTS) expect(data[p].variants[v]).toEqual(format(fixture(), p, { variant: v }).parts)
    expect(data.mastodon.native).toEqual({ min: 300_000, max: null, thread: false })
    expect(data.bluesky.native).toBeNull()
    const out = temp(); buildCrosspostDemo(out)
    for (const f of ["index.html", "tokens.css", "demo.js", "p111.jpg"]) expect(existsSync(join(out, f))).toBe(true)
  })

})

describe("variants, edits and files", () => {
  const long = { ...post, title: "Заголовок", text: "Заголовок\n\nПервый абзац с главной мыслью.\n\n" + "Подробности и пример. ".repeat(80) }
  it.each(PLATFORM_IDS)("%s builds every variant within the limit", platform => {
    for (const variant of VARIANTS) {
      const plan = format(long, platform, { variant })
      expect(plan.variant).toBe(variant)
      expect(plan.counts.every(n => n <= plan.limit)).toBe(true)
      expect(plan.parts.at(-1)).toContain(long.url)
      if (variant !== "full") expect(plan.parts).toHaveLength(1)
      if (variant === "short") expect(plan.counts[0]).toBeLessThanOrEqual(SHORT)
    }
  })
  it("teaser keeps the title and the opening, then links to the original", () => {
    const plan = format(long, "linkedin", { variant: "teaser" })
    expect(plan.parts[0]).toBe(`Заголовок\n\nПервый абзац с главной мыслью.\n\nЧитать полностью: ${long.url}`)
  })
  it("edited text replaces the parts and is held to the same limit", () => {
    const plan = format(long, "bluesky", { text: ["Моя первая часть", "  Вторая часть  "] })
    expect(plan.parts).toEqual(["Моя первая часть", "Вторая часть"])
    expect(plan.edited).toBe(true)
    expect(() => format(long, "bluesky", { text: ["я".repeat(301)] })).toThrow("Limit exceeded")
    expect(() => format(long, "linkedin", { text: ["раз", "два"] })).toThrow("no threads")
    expect(() => format(long, "bluesky", { text: ["  "] })).toThrow("Empty")
  })
  it("files: attach by hand where the platform takes them, otherwise a link to the original", () => {
    const files = [{ name: "deck.pdf", url: "https://sample.seomeow.com/cdn/deck.pdf" }]
    const vk = format({ ...post, files }, "vk")
    expect(vk.files).toEqual(files); expect(vk.fileLinks).toEqual([])
    for (const p of ["bluesky", "mastodon", "linkedin", "x"] as Platform[]) {
      const plan = format({ ...post, files }, p)
      expect(plan.files).toEqual([]); expect(plan.fileLinks).toEqual(files)
      expect(plan.parts.at(-1)).toContain(post.url)
    }
  })
  it("images follow each platform's photo limit and go with the first thread part", async () => {
    const images = Array.from({ length: 6 }, (_, i) => ({ url: `https://sample.seomeow.com/cdn/${i}.png`, alt: "Фото" }))
    for (const p of PLATFORM_IDS) expect(format({ ...post, images }, p).images).toHaveLength(Math.min(6, PLATFORMS[p].images))
    const network = apiMock()
    await crosspost({ ...post, images, text: "Содержательный текст. ".repeat(70) }, ["mastodon"], { publish: true, env: credentials, fetch: network, stateDir: temp() })
    const statuses = network.mock.calls.filter(([url]) => String(url).endsWith("/api/v1/statuses")).map(([, init]) => JSON.parse(init!.body as string))
    expect(statuses.length).toBeGreaterThan(1)
    expect(statuses[0].media_ids).toHaveLength(4)
    expect(statuses.slice(1).every(s => s.media_ids.length === 0)).toBe(true)
  })
})

describe("publish time", () => {
  const now = new Date("2026-12-09T10:00:00Z")
  const fresh = { ...post, createdAt: "2026-12-09T10:00:00Z" }
  it("parses now, delays after the blog post and zoned ISO times", () => {
    expect(publishTime(undefined, fresh, now)).toEqual(now)
    expect(publishTime("+30m", fresh, now).toISOString()).toBe("2026-12-09T10:30:00.000Z")
    expect(publishTime("+2h", fresh, now).toISOString()).toBe("2026-12-09T12:00:00.000Z")
    expect(publishTime("2026-12-10T09:00:00+03:00", fresh, now).toISOString()).toBe("2026-12-10T06:00:00.000Z")
    expect(() => publishTime("2026-12-10T09:00", fresh, now)).toThrow("zone")
    expect(() => publishTime("tomorrow", fresh, now)).toThrow("zone")
  })
  it("native where the API schedules a single post, queue otherwise, reminder for manual", () => {
    const single = format(fresh, "mastodon")
    const thread = format({ ...fresh, text: "Содержательный текст. ".repeat(70) }, "mastodon")
    const at = (m: number) => new Date(now.getTime() + m * 60_000)
    expect(scheduleFor(single, at(0), now)).toBe("now")
    expect(scheduleFor(single, at(30), now)).toBe("native")
    expect(scheduleFor(single, at(2), now)).toBe("queue")
    expect(scheduleFor(thread, at(30), now)).toBe("queue")
    expect(scheduleFor(format(fresh, "facebook"), at(9), now)).toBe("queue")
    expect(scheduleFor(format(fresh, "facebook"), at(60), now)).toBe("native")
    expect(scheduleFor(format(fresh, "facebook"), at(76 * 24 * 60), now)).toBe("queue")
    expect(scheduleFor(format(fresh, "bluesky"), at(60), now)).toBe("queue")
    expect(scheduleFor(format(fresh, "vk"), at(60), now)).toBe("reminder")
  })
  it("dry-run shows the time and how it will be published for every target", async () => {
    const network = vi.fn() as unknown as typeof fetch
    const result = await crosspost(fresh, PLATFORM_IDS, { now, fetch: network, options: { mastodon: { at: "+1h" }, bluesky: { at: "+1h" }, vk: { at: "2026-12-09T15:00:00+03:00" } } })
    const by = Object.fromEntries(result.map(r => [r.plan.platform, r.plan]))
    expect(by.mastodon).toMatchObject({ publishAt: "2026-12-09T11:00:00.000Z", schedule: "native" })
    expect(by.bluesky).toMatchObject({ publishAt: "2026-12-09T11:00:00.000Z", schedule: "queue" })
    expect(by.vk).toMatchObject({ publishAt: "2026-12-09T12:00:00.000Z", schedule: "reminder" })
    expect(by.threads).toMatchObject({ publishAt: now.toISOString(), schedule: "now" })
    expect(network).not.toHaveBeenCalled()
  })
  it("queued posts are not sent or journaled until due, then sent once", async () => {
    const network = apiMock(); const state = temp()
    const o = { publish: true, env: credentials, fetch: network, stateDir: state, options: { bluesky: { at: "+1h" } } }
    expect((await crosspost(fresh, ["bluesky"], { ...o, now }))[0]!.status).toBe("queued")
    expect(network).not.toHaveBeenCalled()
    const later = new Date(now.getTime() + 61 * 60_000)
    expect((await crosspost(fresh, ["bluesky"], { ...o, now: later }))[0]!.status).toBe("sent")
    expect((await crosspost(fresh, ["bluesky"], { ...o, now: later }))[0]!.status).toBe("already-sent")
  })
  it("Mastodon and Facebook schedule natively through their API parameters", async () => {
    const network = apiMock()
    const o = { publish: true, env: credentials, fetch: network, stateDir: temp(), now, options: { mastodon: { at: "+1h" }, facebook: { at: "+1h" } } }
    const result = await crosspost(fresh, ["mastodon", "facebook"], o)
    expect(result.map(r => r.status)).toEqual(["scheduled", "scheduled"])
    const body = (end: string) => JSON.parse(network.mock.calls.find(([url]) => String(url).includes(end))![1]!.body as string)
    expect(body("/api/v1/statuses").scheduled_at).toBe("2026-12-09T11:00:00.000Z")
    expect(body("graph.facebook.com")).toMatchObject({ published: false, scheduled_publish_time: Date.parse("2026-12-09T11:00:00Z") / 1000 })
  })
  it("plan file sets defaults per platform and overrides per post", () => {
    const data = { targets: { bluesky: { at: "+30m", variant: "teaser" } }, posts: { [post.url]: { bluesky: { text: ["Своими словами"] } } } }
    expect(planOptions(data, post)).toEqual({ bluesky: { at: "+30m", variant: "teaser", text: ["Своими словами"] } })
    expect(planOptions(data, { ...post, url: "https://sample.seomeow.com/post/2" })).toEqual({ bluesky: { at: "+30m", variant: "teaser" } })
    expect(() => planOptions({ targets: { myspace: {} } }, post)).toThrow("Invalid plan entry")
    expect(() => planOptions({ targets: { bluesky: { token: "x" } } }, post)).toThrow("Invalid plan entry")
  })
  it("CLI demo reads --plan and --at in dry-run", async () => {
    const dir = temp(); const file = join(dir, "plan.json")
    writeFileSync(file, JSON.stringify({ targets: { mastodon: { variant: "short" } } }))
    const lines: string[] = []
    expect(await main(["demo", "--plan", file, "--at", "+1h", "--targets", "mastodon,vk"], {}, s => lines.push(s))).toBe(0)
    const out = JSON.parse(lines[0]!)
    expect(out.result[0].plan).toMatchObject({ variant: "short", schedule: "now" })
    expect(out.result[1].plan.schedule).toBe("reminder")
  })
})

describe("review fixes: journal identity, path, pending, Threads, scan", () => {
  it("a changed slug or URL of the same post is not posted again", async () => {
    const network = apiMock(); const state = temp()
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    expect((await crosspost(post, ["bluesky"], o))[0]!.status).toBe("sent")
    expect((await crosspost({ ...post, url: "https://sample.seomeow.com/post/renamed-slug" }, ["bluesky"], o))[0]!.status).toBe("already-sent")
  })
  it("account spelling (case, leading @, @server) does not create a second identity", async () => {
    const network = apiMock(); const state = temp()
    const o = { publish: true, fetch: network, stateDir: state }
    await crosspost(post, ["mastodon"], { ...o, env: { ...credentials, MASTODON_ACCOUNT: "Author" } })
    expect((await crosspost(post, ["mastodon"], { ...o, env: { ...credentials, MASTODON_ACCOUNT: "@author@mastodon.social" } }))[0]!.status).toBe("already-sent")
    expect((await crosspost(post, ["bluesky"], { ...o, env: credentials }))[0]!.status).toBe("sent")
    expect((await crosspost(post, ["bluesky"], { ...o, env: { ...credentials, BLUESKY_HANDLE: "@Author.bsky.social" } }))[0]!.status).toBe("already-sent")
  })
  it("journals written by 0.1.0 (URL key) still block a repost", async () => {
    const state = temp(); const network = apiMock()
    writeFileSync(join(state, "journal.json"), JSON.stringify({ [hash(`${post.url}\nthreads\n123`)]: { digest: "old", receipts: [{ id: "one" }], pending: false, done: true } }))
    expect((await crosspost(post, ["threads"], { publish: true, env: credentials, fetch: network, stateDir: state }))[0]!.status).toBe("already-sent")
    expect(network).not.toHaveBeenCalled()
  })
  it("default journal lives in the package, not in the current folder", () => {
    expect(DEFAULT_STATE).toBe(join(new URL("..", import.meta.url).pathname, "state").replace(/\/$/, ""))
    expect(readFileSync(new URL("../../../.gitignore", import.meta.url), "utf8")).toContain("extensions/crosspost/state/")
  })
  it("a missing image fails before pending, so the next run can send", async () => {
    const state = temp(); const base = apiMock(); let broken = true
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => broken && String(input).includes("/cdn/") ? new Response("no", { status: 404 }) : base(input, init)) as typeof fetch
    const withImage = { ...post, images: [{ url: "https://sample.seomeow.com/cdn/photo.png", alt: "Фото" }] }
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    await expect(crosspost(withImage, ["bluesky", "mastodon"], o)).rejects.toThrow("Source image HTTP 404")
    expect(reconcile(state)).toEqual([])
    broken = false
    expect((await crosspost(withImage, ["bluesky", "mastodon"], o)).map(r => r.status)).toEqual(["sent", "sent"])
  })
  it("Threads waits for a FINISHED container before publishing", async () => {
    const base = apiMock(); const states = ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"]; const waits: number[] = []
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes("fields=status") ? json({ status: states.shift() }) : base(input, init)) as typeof fetch
    const result = await crosspost(post, ["threads"], { publish: true, env: credentials, fetch: network, stateDir: temp(), adapter: { sleep: async ms => { waits.push(ms) } } })
    expect(result[0]!.status).toBe("sent")
    expect(waits).toEqual([30_000, 60_000])
    const urls = (network as unknown as { mock: { calls: [RequestInfo | URL][] } }).mock.calls.map(([u]) => String(u))
    expect(urls.findIndex(u => u.endsWith("threads_publish"))).toBeGreaterThan(urls.lastIndexOf(urls.find(u => u.includes("fields=status"))!))
  })
  it.each(["ERROR", "EXPIRED"])("Threads container %s publishes nothing and leaves no pending entry", async status => {
    const base = apiMock(); const state = temp()
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes("fields=status") ? json({ status }) : base(input, init)) as typeof fetch
    await expect(crosspost(post, ["threads"], { publish: true, env: credentials, fetch: network, stateDir: state })).rejects.toThrow("nothing published")
    expect((network as unknown as { mock: { calls: [RequestInfo | URL][] } }).mock.calls.some(([u]) => String(u).endsWith("threads_publish"))).toBe(false)
    expect(reconcile(state)).toEqual([])
  })
  it("Threads gives up after 5 minutes of processing", async () => {
    const base = apiMock()
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes("fields=status") ? json({ status: "IN_PROGRESS" }) : base(input, init)) as typeof fetch
    await expect(crosspost(post, ["threads"], { publish: true, env: credentials, fetch: network, stateDir: temp(), adapter: { sleep: async () => {} } })).rejects.toThrow("5 minutes")
  })
  it("reconcile lists pending entries, records a checked ID or clears for retry", async () => {
    const state = temp(); const base = apiMock(); let lose = true
    const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { if (lose && String(input).endsWith("/api/v1/statuses")) throw new Error("lost"); return base(input, init) }) as typeof fetch
    const o = { publish: true, env: credentials, fetch: network, stateDir: state }
    await expect(crosspost(post, ["mastodon"], o)).rejects.toThrow("Provider request failed")
    const [pending] = reconcile(state)
    expect(pending).toMatchObject({ url: post.url, platform: "mastodon", account: "https://mastodon.social/author", part: 1 })
    expect(() => reconcile(state, pending!.key)).toThrow("--sent")
    reconcile(state, pending!.key, { retry: true })
    expect(reconcile(state)).toEqual([])
    lose = false
    expect((await crosspost(post, ["mastodon"], o))[0]!.status).toBe("sent")
    lose = true
    const other = { ...post, id: "p2" }
    await expect(crosspost(other, ["mastodon"], o)).rejects.toThrow()
    const lines: string[] = []
    expect(await main(["reconcile", "--state", state], {}, s => lines.push(s))).toBe(0)
    const key = JSON.parse(lines[0]!).pending[0].key
    expect(await main(["reconcile", "--state", state, "--key", key, "--sent", "109876"], {}, () => {})).toBe(0)
    expect(reconcile(state)).toEqual([])
    lose = false
    expect((await crosspost(other, ["mastodon"], o))[0]!.status).toBe("already-sent")
  })
  it("scan skips old summaries without getPost and stops at the first fully old page", async () => {
    const saved = JSON.parse(readFileSync(new URL("../demo/post.json", import.meta.url), "utf8")).post
    const data: Record<string, unknown> = {
      "/api/v1/posts?page=0&size=50": { posts: [{ slug: "new", lastModifiedAt: "2026-12-03T10:00:00Z" }, { slug: "old-edited", lastModifiedAt: "2026-12-02T10:00:00Z" }, { slug: "old", lastModifiedAt: "2026-11-01T10:00:00Z" }], nextPage: 1 },
      "/api/v1/posts?page=1&size=50": { posts: [{ slug: "older", lastModifiedAt: "2026-10-01T10:00:00Z" }], nextPage: 2 },
      "/api/v1/posts/new": { ...saved, slug: "new", createdAt: "2026-12-03T10:00:00Z" },
      "/api/v1/posts/old-edited": { ...saved, slug: "old-edited", createdAt: "2026-11-02T10:00:00Z" },
    }
    const network = vi.fn(async (input: RequestInfo | URL) => {
      const u = new URL(String(input)); const d = data[u.pathname + u.search]
      if (!d) throw new Error(`Unexpected request ${u.pathname}${u.search}`)
      return json(d)
    }) as typeof fetch
    const posts = await readPosts("sample", "2026-12-01T00:00:00Z", network)
    expect(posts.map(p => p.url)).toEqual(["https://sample.seomeow.com/post/new"])
    expect(network).toHaveBeenCalledTimes(4)
  })
})
