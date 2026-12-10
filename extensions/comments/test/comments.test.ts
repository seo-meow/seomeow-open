import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { main } from "../src/cli.js"
import { buildView, displayName } from "../src/moderate.js"
import { htmlToText, parseDiscussionHtml } from "../src/parse.js"
import { buildBlogPostingJsonLd, groupThreads, jsonLdScript, renderCommentsHtml, renderForSettings, renderTelegramWidget } from "../src/render.js"
import { CommentsService, handle, telegramPostId } from "../src/service.js"
import { DEFAULT_SETTINGS, resolveSettings } from "../src/settings.js"
import { cachedSource, discussionEmbedUrl, fixtureBlogFetch, fixtureSource, mtprotoSource, sourceFromEnv, telegramEmbedSource, type CommentsSource } from "../src/sources.js"
import { fileStore, Installation, memoryStore } from "../src/state.js"
import type { Thread } from "../src/types.js"

const FIXTURES = join(import.meta.dirname, "fixtures")
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8")
const REPO = join(import.meta.dirname, "..", "..", "..")

/** A tiny JPEG standing in for a commenter's photo on Telegram's CDN. */
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9])

function demoThread(): Thread {
  return parseDiscussionHtml(fixture("demo_channel_10.html"), { channel: "demo_channel", postId: 10, channelTitle: "Demo Channel" })
}

/** A fetch that answers the blog's public API from fixtures and t.me from the fixture HTML; it records every URL. */
function fakeFetch(calls: string[], overrides: Record<string, () => Response> = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    calls.push(url)
    for (const [prefix, make] of Object.entries(overrides)) if (url.startsWith(prefix)) return make()
    const json = (name: string) => new Response(fixture(name), { status: 200, headers: { "content-type": "application/json" } })
    const u = new URL(url)
    if (u.host === "demo-channel.seomeow.com") {
      if (u.pathname === "/api/v1/channel") return json("api-channel.json")
      if (u.pathname === "/api/v1/posts") return json("api-posts.json")
      const m = /^\/api\/v1\/posts\/(\d+)-/.exec(u.pathname)
      if (m && existsSync(join(FIXTURES, `api-post-${m[1]}.json`))) return json(`api-post-${m[1]}.json`)
      return new Response(JSON.stringify({ status: 404 }), { status: 404 })
    }
    if (u.host === "cdn4.telesco.pe") return new Response(PHOTO, { status: 200, headers: { "content-type": "image/jpeg" } })
    if (u.host === "t.me") {
      const [, channel, post] = u.pathname.split("/")
      try {
        return new Response(fixture(`${channel}_${post}.html`), { status: 200 })
      } catch {
        return new Response(fixture("no-discussion.html"), { status: 200 })
      }
    }
    throw new Error(`unexpected request ${url}`)
  }) as typeof fetch
}

function service(installation: Installation, calls: string[], overrides?: Record<string, () => Response>) {
  const f = fakeFetch(calls, overrides)
  return new CommentsService({ blog: "https://demo-channel.seomeow.com", installation, fetch: f, source: telegramEmbedSource({ fetch: f }) })
}

describe("parse: Telegram discussion widget page", () => {
  it("reads id, reply, display name, text, date and edited mark; skips comments without text", () => {
    const t = demoThread()
    expect(t.status).toBe("ok")
    expect(t.total).toBe(12)
    expect(t.skippedNonText).toBe(1)
    expect(t.comments.map((c) => c.id)).toEqual([101, 102, 103, 104, 105, 106, 108, 109])
    const [first, second] = t.comments
    expect(first).toMatchObject({ id: 101, replyTo: null, authorName: "Ivan Petrov", authorKind: "reader", date: "2026-11-30T10:00:00.000Z", edited: false })
    expect(second).toMatchObject({ id: 102, replyTo: 101, authorKind: "channel", text: "Ivan, glad it helps.\n\nMore on this next week.", edited: true })
    expect(t.comments.find((c) => c.id === 109)?.authorKind).toBe("channel")
    expect(t.comments.find((c) => c.id === 108)).toMatchObject({ authorName: "Hacker <img>", text: "<script>alert(1)</script> is just text & stays text" })
  })

  it("keeps no username, profile link or peer id in the parsed data; the photo link only as photoUrl", () => {
    const thread = demoThread()
    const json = JSON.stringify(thread)
    for (const leak of ["ivan_demo_user", "spam_bot_demo", "c1000000001", "data-peer"]) expect(json).not.toContain(leak)
    expect(thread.comments[0]?.photoUrl).toBe("https://cdn4.telesco.pe/file/fake.jpg")
  })

  it("tells a channel without a discussion group from a post without comments", () => {
    expect(parseDiscussionHtml(fixture("no-discussion.html"), { channel: "x_chan", postId: 1 })).toMatchObject({ status: "no_discussion", comments: [] })
    expect(parseDiscussionHtml(fixture("demo_channel_11.html"), { channel: "demo_channel", postId: 11 })).toMatchObject({ status: "empty", total: 0, comments: [] })
  })

  it("rejects a page that is not the discussion widget", () => {
    expect(() => parseDiscussionHtml("<html><body>captcha</body></html>", { channel: "x_chan", postId: 1 })).toThrow(/not a Telegram discussion widget page/)
  })

  it("turns emoji images into their characters and collects links", () => {
    const grin = String.fromCodePoint(0x1f601)
    const r = htmlToText(`a<i class="emoji" style="x"><b>${grin}</b></i><br/><a href="https://e.com/?a=1&amp;b=2">link</a>`)
    expect(r.text).toBe(`a${grin}\nlink`)
    expect(r.links).toEqual(["https://e.com/?a=1&b=2"])
  })

  it("strips split and nested tags completely; the plain text is escaped when rendered (CodeQL js/incomplete-multi-character-sanitization)", () => {
    // One pass of /<[^>]+>/ over these leaves a working <script> tag.
    expect(htmlToText("a<scr<b>ipt>alert(1)</script>b").text).toBe("aalert(1)b")
    expect(htmlToText("<<b>script>x").text).not.toMatch(/<script/i)
    expect(htmlToText("<sc<i>r</i>ipt>x").text).not.toMatch(/<script/i)
    // What a commenter typed as text stays text: decoded here, escaped by the renderer.
    const typed = htmlToText("Look: &lt;script&gt;alert(1)&lt;/script&gt; <scr<b>ipt>x</script> and that is all I wanted to say").text
    expect(typed).toContain("<script>alert(1)</script>")
    const t = demoThread()
    t.comments[0]!.text = typed
    const html = renderCommentsHtml(buildView(t, DEFAULT_SETTINGS))
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).not.toMatch(/<script/i)
  })
})

describe("moderation and privacy", () => {
  it("default settings: first names, spam rules, short replies hidden, links hidden, author replies kept", () => {
    const v = buildView(demoThread(), DEFAULT_SETTINGS)
    expect(v.comments.map((c) => [c.id, c.name, c.parentId])).toEqual([
      [101, "Ivan", null],
      [102, "Demo Channel", 101],
      [106, "Olga", null],
      [108, "Hacker", null], // its parent 103 is hidden: shown as top level
      [109, "Demo Channel", 106],
    ])
    expect(v.hidden).toEqual([
      { id: 103, reason: "too_short" },
      { id: 104, reason: "invite_link" },
      { id: 105, reason: "repeated" },
    ])
    expect(v.comments.find((c) => c.id === 106)?.text).toBe("Source: [ссылка скрыта] worth reading")
    expect(v.more).toBe(7)
    expect(v.discussionUrl).toBe("https://t.me/demo_channel/10")
    expect(v.comments[0]?.url).toBe("https://t.me/demo_channel/10?comment=101")
  })

  it("names: full, first word, anonymous", () => {
    expect(displayName("Ivan Petrov", "full")).toBe("Ivan Petrov")
    expect(displayName("Ivan Petrov", "first_name")).toBe("Ivan")
    expect(displayName("Ivan Petrov", "anonymous")).toBe("Читатель")
    expect(displayName("Ivan Petrov", "anonymous", "en")).toBe("Reader")
    const v = buildView(demoThread(), { ...DEFAULT_SETTINGS, show_names: "anonymous" })
    expect(v.comments.filter((c) => !c.isAuthor).every((c) => c.name === "Читатель")).toBe(true)
  })

  it("links kept with hide_links false; owner-hidden, manual approval and the limit", () => {
    const t = demoThread()
    expect(buildView(t, { ...DEFAULT_SETTINGS, hide_links: false }).comments.find((c) => c.id === 106)?.links).toEqual(["https://example.com/report?a=1&b=2"])
    const hidden = buildView(t, DEFAULT_SETTINGS, { hidden: new Set([101]), approved: new Set() })
    expect(hidden.hidden).toContainEqual({ id: 101, reason: "owner_hidden" })
    expect(hidden.hidden).toContainEqual({ id: 102, reason: "parent_hidden" })
    expect(hidden.comments.map((c) => c.id)).toEqual([105, 106, 108, 109]) // 105 repeats 101 word for word: with 101 hidden it is no longer a repeat
    const manual = buildView(t, { ...DEFAULT_SETTINGS, moderation: "manual" }, { hidden: new Set(), approved: new Set([106]) })
    expect(manual.comments.map((c) => c.id)).toEqual([106])
    expect(buildView(t, { ...DEFAULT_SETTINGS, max_per_post: 2 }).comments.map((c) => c.id)).toEqual([101, 102])
  })

  it("hiding a comment hides its replies (the owner's too); a reply to a rule-hidden comment is top level in the list and in JSON-LD", () => {
    const t = demoThread()
    const settings = { ...DEFAULT_SETTINGS, view: "list" as const }
    const post = { url: "https://demo-channel.seomeow.com/post/10-x", headline: "X", channelName: "Demo Channel" }
    // Owner hides 106: the channel's reply 109 goes with it, nowhere in the list or JSON-LD.
    const v = buildView(t, settings, { hidden: new Set([106]), approved: new Set() })
    expect(v.hidden).toEqual(expect.arrayContaining([{ id: 106, reason: "owner_hidden" }, { id: 109, reason: "parent_hidden" }]))
    const html = renderCommentsHtml(v)
    expect(html).not.toContain('id="comment-106"')
    expect(html).not.toContain('id="comment-109"')
    // All comments hidden: no "no comments yet" next to "N more on Telegram".
    const allHidden = renderCommentsHtml(buildView(t, settings, { hidden: new Set(t.comments.map((c) => c.id)), approved: new Set() }))
    expect(allHidden).not.toContain("Пока нет комментариев")
    expect(allHidden).toContain("Ещё 12 в Telegram")
    const ld = buildBlogPostingJsonLd(post, v) as Record<string, any>
    expect(JSON.stringify(ld)).not.toContain("comment=109")
    expect(ld.commentCount).toBe(v.comments.length)
    // Unhide: the reply is back under its comment.
    const back = buildView(t, settings)
    expect(back.comments.find((c) => c.id === 109)?.parentId).toBe(106)
    // 108 answers 103, which the too_short rule hides: 108 is a root, no reply class, a root Comment.
    const html2 = renderCommentsHtml(back)
    expect(html2).toMatch(/<li class="smc-comment" id="comment-108">/)
    expect(html2).not.toMatch(/<li class="[^"]*smc-reply[^"]*" id="comment-108">/)
    expect((buildBlogPostingJsonLd(post, back) as any).comment.map((c: any) => c.url)).toContain("https://t.me/demo_channel/10?comment=108")
    // Every li with smc-reply has a shown parent.
    for (const view of [v, back]) {
      const ids = new Set(view.comments.map((c) => c.id))
      for (const c of view.comments) if (c.parentId !== null) expect(ids.has(c.parentId)).toBe(true)
    }
  })
})

describe("render", () => {
  it("server-rendered list escapes names and text and marks links ugc nofollow", () => {
    const html = renderCommentsHtml(buildView(demoThread(), { ...DEFAULT_SETTINGS, show_names: "full", hide_links: false }))
    expect(html).toContain("Hacker &lt;img&gt;")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).not.toContain("<script>")
    expect(html).toContain('<a href="https://example.com/report?a=1&amp;b=2" rel="ugc nofollow noopener"')
    expect(html).toContain("Обсуждение в Telegram")
    expect(html).toContain("Ещё 7 в Telegram")
    expect(html).toContain('href="https://t.me/demo_channel/10"')
    expect(html).toContain('<span class="smc-badge">Автор</span>')
    for (const leak of ["ivan_demo_user", "telesco.pe", "userpic"]) expect(html).not.toContain(leak)
  })

  it("threads with the author's answer go first, marked; every comment links to itself in Telegram for a reply", () => {
    const view = buildView(demoThread(), { ...DEFAULT_SETTINGS, show_names: "full" })
    const threads = groupThreads(view.comments)
    // Every shown comment is in exactly one thread, and a reply never opens a thread.
    expect(threads.flatMap((th) => th.comments.map((c) => c.id)).sort()).toEqual(view.comments.map((c) => c.id).sort())
    for (const th of threads) expect(th.comments[0]?.parentId).toBeNull()
    const pinnedFirst = threads.findIndex((th) => !th.pinned)
    expect(threads.slice(0, pinnedFirst === -1 ? threads.length : pinnedFirst).every((th) => th.pinned)).toBe(true)
    expect(threads.slice(pinnedFirst === -1 ? threads.length : pinnedFirst).some((th) => th.pinned)).toBe(false)
    expect(threads[0]?.pinned).toBe(true)
    expect(threads[0]?.comments.slice(1).some((c) => c.isAuthor)).toBe(true)
    const html = renderCommentsHtml(view)
    expect(html).toContain('<li class="smc-thread smc-pinned"><p class="smc-pin">Ответ автора</p>')
    expect(html.indexOf("smc-pinned")).toBeLessThan(html.indexOf('<li class="smc-thread">'))
    for (const c of view.comments) {
      expect(html).toContain(`<a class="smc-reply-link" href="https://t.me/demo_channel/10?comment=${c.id}"`)
    }
    expect(html).toMatch(/<span class="smc-count">\d+ комментари(й|я|ев)<\/span>/)
  })

  it("styles: dark only by the page's switch (.dark or data-theme), never by the system setting", async () => {
    const { COMMENTS_CSS } = await import("../src/render.js")
    expect(COMMENTS_CSS).not.toContain("prefers-color-scheme")
    expect(COMMENTS_CSS).toContain(".dark .smc-discussion")
    expect(COMMENTS_CSS).toContain('.smc-discussion[data-theme="dark"]')
  })

  it("groupThreads keeps deep replies in their thread and an author's top-level comment unpinned", () => {
    const c = (id: number, parentId: number | null, isAuthor = false) => ({ id, parentId, name: `n${id}`, isAuthor, text: "t", links: [], date: "2026-12-01T00:00:00Z", edited: false, url: `u${id}` })
    const threads = groupThreads([c(1, null, true), c(2, null), c(3, 2), c(4, 3, true), c(5, null)])
    expect(threads.map((th) => [th.pinned, th.comments.map((x) => x.id)])).toEqual([
      [true, [2, 3, 4]],
      [false, [1]],
      [false, [5]],
    ])
  })

  it("official widget snippet, and nothing but the CTA without a discussion group", () => {
    expect(renderTelegramWidget("demo_channel", 10, { limit: 5 })).toBe(
      '<script async src="https://telegram.org/js/telegram-widget.js?22" data-telegram-discussion="demo_channel/10" data-comments-limit="5"></script>',
    )
    expect(() => renderTelegramWidget('x" onload="alert(1)', 10)).toThrow()
    const none = buildView(parseDiscussionHtml(fixture("no-discussion.html"), { channel: "demo_channel", postId: 12 }), DEFAULT_SETTINGS)
    expect(renderCommentsHtml(none)).toBe("")
    expect(renderForSettings(none, DEFAULT_SETTINGS)).toContain("Обсудить в Telegram")
    expect(renderForSettings(none, DEFAULT_SETTINGS)).not.toContain("telegram-widget.js")
    const ok = buildView(demoThread(), DEFAULT_SETTINGS)
    expect(renderForSettings(ok, DEFAULT_SETTINGS)).toContain('data-telegram-discussion="demo_channel/10" data-comments-limit="50"')
    expect(renderForSettings(ok, { ...DEFAULT_SETTINGS, view: "list" })).toContain('class="smc-discussion"')
  })

  it("JSON-LD: Comment inside BlogPosting, replies nested, no DiscussionForumPosting, < escaped in the script", () => {
    const view = buildView(demoThread(), DEFAULT_SETTINGS)
    const ld = buildBlogPostingJsonLd({ url: "https://demo-channel.seomeow.com/post/10-x", headline: "X", channelName: "Demo Channel" }, view) as Record<string, any>
    expect(ld["@type"]).toBe("BlogPosting")
    expect(ld.commentCount).toBe(5)
    expect(ld.discussionUrl).toBe("https://t.me/demo_channel/10")
    expect(ld.comment.map((c: any) => c.author.name)).toEqual(["Ivan", "Olga", "Hacker"])
    expect(ld.comment[0].comment[0]).toMatchObject({ "@type": "Comment", author: { "@type": "Organization", name: "Demo Channel" } })
    expect(JSON.stringify(ld)).not.toContain("DiscussionForumPosting")
    const script = jsonLdScript(ld)
    expect(script).not.toMatch(/<\/script>.*<\/script>/s)
    expect(script.match(/<script/g)).toHaveLength(1)
  })
})

describe("installation: off by default, off leaves no trace, on again keeps settings", () => {
  it("off by default; while off nothing is requested", async () => {
    const installation = new Installation(memoryStore())
    expect(installation.isEnabled()).toBe(false)
    const calls: string[] = []
    const s = service(installation, calls)
    await expect(s.forPost("10-first-demo-post")).rejects.toThrow(/extension is off/)
    const r = await handle(s, installation, new URL("http://x/api/comments/10-first-demo-post"))
    expect(r.status).toBe(404)
    expect(JSON.parse(r.body).error).toBe("extension-off")
    expect((await handle(s, installation, new URL("http://x/embed/10-first-demo-post"))).status).toBe(404)
    expect((await handle(s, installation, new URL("http://x/"))).status).toBe(404)
    expect(calls).toEqual([])
  })

  it("disable keeps settings and hidden comments; enable restores them; reset deletes them", () => {
    const dir = mkdtempSync(join(tmpdir(), "smc-"))
    try {
      const installation = new Installation(fileStore(join(dir, "state.json")))
      installation.enable()
      installation.set("show_names", "full")
      installation.set("min_length", "3")
      installation.hide(10, 101)
      installation.disable()
      const again = new Installation(fileStore(join(dir, "state.json")))
      expect(again.isEnabled()).toBe(false)
      again.enable()
      expect(again.settings()).toMatchObject({ show_names: "full", min_length: 3 })
      expect([...again.decisionsFor(10).hidden]).toEqual([101])
      again.reset()
      expect(again.isEnabled()).toBe(false)
      expect(again.settings()).toEqual(DEFAULT_SETTINGS)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("rejects invalid settings and ignores broken stored values", () => {
    const installation = new Installation(memoryStore())
    expect(() => installation.set("show_names", "nickname")).toThrow(/expected one of/)
    expect(() => installation.set("max_per_post", "0")).toThrow(/from 1 to 500/)
    expect(() => installation.set("user_ids", "1")).toThrow(/unknown setting/)
    expect(resolveSettings({ view: "iframe", min_length: -1, hide_links: "false" })).toEqual({ ...DEFAULT_SETTINGS, hide_links: false })
  })

  it("settings match the manifest: same keys, same defaults, valid against its schema", () => {
    const manifest = loadRegistry(join(REPO, "registry", "extensions")).extensions.find((e) => e.id === "comments")!
    const props = manifest.settings!.properties as Record<string, { default?: unknown }>
    expect(Object.keys(props).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) expect(props[key]?.default).toEqual(value)
    expect(validateSettings(manifest.settings!, { ...DEFAULT_SETTINGS }).valid).toBe(true)
  })
})

describe("service: blog public API + source", () => {
  let installation: Installation
  beforeEach(() => {
    installation = new Installation(memoryStore())
    installation.enable()
  })

  it("happy path: post -> Telegram id -> discussion -> HTML and JSON-LD, only public URLs requested", async () => {
    const calls: string[] = []
    installation.set("view", "list")
    const r = await service(installation, calls).forPost("10-first-demo-post")
    expect(r.postId).toBe(10)
    expect(r.postUrl).toBe("https://demo-channel.seomeow.com/post/10-first-demo-post")
    expect(r.view.comments).toHaveLength(5)
    expect(r.html).toContain('class="smc-discussion"')
    expect((r.jsonLd as any).headline).toBe("First demo post")
    expect(calls.sort()).toEqual([
      "https://cdn4.telesco.pe/file/fake.jpg",
      "https://demo-channel.seomeow.com/api/v1/channel",
      "https://demo-channel.seomeow.com/api/v1/posts/10-first-demo-post",
      "https://t.me/demo_channel/10?embed=1&discussion=1&comments_limit=50",
    ])
  })

  it("photos: kept by the service under their hash, served from /avatars, never Telegram's link; off with the setting or anonymous names", async () => {
    installation.set("view", "list")
    const s = service(installation, [])
    const r = await s.forPost("10-first-demo-post")
    const avatar = r.view.comments[0]?.avatar
    expect(avatar).toMatch(/^\/avatars\/[0-9a-f]{64}\.jpg$/)
    expect(r.view.comments.every((c) => c.photoSource === undefined)).toBe(true)
    expect(r.html).toContain(`<img class="smc-photo" src="${avatar}" alt=""`)
    for (const out of [r.html, JSON.stringify(r.view), JSON.stringify(r.jsonLd)]) expect(out).not.toContain("telesco.pe")
    const photo = await handle(s, installation, new URL(`http://x${avatar}`))
    expect(photo).toMatchObject({ status: 200, type: "image/jpeg" })
    expect(photo.photo).toEqual(PHOTO)
    expect((await handle(s, installation, new URL("http://x/avatars/../../etc/passwd"))).status).toBe(404)
    expect((await handle(s, installation, new URL(`http://x/avatars/${"0".repeat(64)}.jpg`))).status).toBe(404)
    installation.set("show_avatars", "false")
    expect((await service(installation, []).forPost("10-first-demo-post")).html).not.toContain("smc-photo")
    installation.set("show_avatars", "true")
    installation.set("show_names", "anonymous")
    expect((await service(installation, []).forPost("10-first-demo-post")).html).not.toContain("smc-photo")
  })

  it("photos: a photo that fails, is not an image or is not on Telegram's CDN is simply not shown", async () => {
    const { AvatarStore } = await import("../src/avatars.js")
    const reply = (res: Response) => (async () => res) as unknown as typeof fetch
    expect(await new AvatarStore({ fetch: reply(new Response("no", { status: 404 })) }).save("https://cdn4.telesco.pe/file/a.jpg")).toBeNull()
    expect(await new AvatarStore({ fetch: reply(new Response("<html>", { headers: { "content-type": "text/html" } })) }).save("https://cdn4.telesco.pe/file/a.jpg")).toBeNull()
    const never = (async () => {
      throw new Error("must not be fetched")
    }) as unknown as typeof fetch
    expect(await new AvatarStore({ fetch: never }).save("https://evil.example/file/a.jpg")).toBeNull()
    expect(await new AvatarStore({ fetch: never }).save("http://cdn4.telesco.pe/file/a.jpg")).toBeNull()
    const big = new Uint8Array(600 * 1024)
    expect(await new AvatarStore({ fetch: reply(new Response(big, { headers: { "content-type": "image/jpeg" } })) }).save("https://cdn4.telesco.pe/file/a.jpg")).toBeNull()
  })

  it("HTTP routes: JSON, embed fragment, demo page, health", async () => {
    const s = service(installation, [])
    const api = await handle(s, installation, new URL("http://x/api/comments/10-first-demo-post"))
    expect(api.status).toBe(200)
    expect(JSON.parse(api.body).view.comments).toHaveLength(5)
    const embed = await handle(s, installation, new URL("http://x/embed/10-first-demo-post"))
    expect(embed.body).toContain("telegram-widget.js")
    expect(embed.body).toContain('"@type":"BlogPosting"')
    const page = await handle(s, installation, new URL("http://x/?posts=3"))
    expect(page.status).toBe(200)
    expect(page.body).toContain("First demo post")
    expect(page.body).toContain("у канала нет группы обсуждений")
    expect(JSON.parse((await handle(s, installation, new URL("http://x/health"))).body)).toMatchObject({ ok: true, enabled: true })
    expect((await handle(s, installation, new URL("http://x/nope"))).status).toBe(404)
  })

  it("errors: unknown post 404, t.me down 502, a non-widget page 503, a slug without a Telegram id", async () => {
    const missing = await handle(service(installation, []), installation, new URL("http://x/api/comments/99-missing"))
    expect(missing.status).toBe(404)
    const down = service(installation, [], { "https://t.me/": () => new Response("busy", { status: 500 }) })
    const r = await handle(down, installation, new URL("http://x/api/comments/10-first-demo-post"))
    expect([r.status, JSON.parse(r.body).error]).toEqual([502, "source-upstream"])
    const odd = service(installation, [], { "https://t.me/": () => new Response("<html>captcha</html>", { status: 200 }) })
    const r2 = await handle(odd, installation, new URL("http://x/api/comments/10-first-demo-post"))
    expect([r2.status, JSON.parse(r2.body).error]).toEqual([503, "source-bad_response"])
    const broken = await handle(service(installation, []), installation, new URL("http://x/api/comments/%E0%A4"))
    expect([broken.status, JSON.parse(broken.body).error]).toEqual([400, "bad-slug"])
    const brokenEmbed = await handle(service(installation, []), installation, new URL("http://x/embed/%E0%A4"))
    expect(brokenEmbed.status).toBe(400)
    installation.disable()
    const off = await handle(service(installation, []), installation, new URL("http://x/api/comments/%E0%A4"))
    expect([off.status, JSON.parse(off.body).error]).toEqual([404, "extension-off"])
    installation.enable()
    expect(() => telegramPostId("about-me")).toThrow(/Telegram post id/)
    expect(() => discussionEmbedUrl("../evil", 1, 5)).toThrow(/public channel username/)
  })

  it("no key / not configured: the mtproto source says what is missing; the default needs no key", async () => {
    await expect(mtprotoSource({}).load({ channel: "demo_channel", postId: 10, limit: 5 })).rejects.toMatchObject({ code: "not_configured" })
    await expect(mtprotoSource({ SEOMEOW_COMMENTS_CRAWL_BOT_URL: "http://crawl" }).load({ channel: "demo_channel", postId: 10, limit: 5 })).rejects.toMatchObject({ code: "not_implemented" })
    expect(sourceFromEnv({}).name).toBe("telegram-embed")
    expect(sourceFromEnv({ SEOMEOW_COMMENTS_SOURCE: "fixture" }).name).toBe("fixture")
    expect(() => sourceFromEnv({ SEOMEOW_COMMENTS_SOURCE: "scraper" })).toThrow(/unknown SEOMEOW_COMMENTS_SOURCE/)
    const s = new CommentsService({ blog: "https://demo-channel.seomeow.com", installation, fetch: fakeFetch([]), source: mtprotoSource({}) })
    const r = await handle(s, installation, new URL("http://x/api/comments/10-first-demo-post"))
    expect([r.status, JSON.parse(r.body).error]).toEqual([503, "source-not_configured"])
  })

  it("fixture source works offline; cache asks the source once per post within the TTL", async () => {
    const t = await fixtureSource(FIXTURES).load({ channel: "demo_channel", postId: 10, limit: 50, channelTitle: "Demo Channel" })
    expect(t.comments).toHaveLength(8)
    let n = 0
    const counting: CommentsSource = { name: "count", load: async (req) => (n++, fixtureSource(FIXTURES).load(req)) }
    let clock = 0
    const cached = cachedSource(counting, 1000, () => clock)
    await cached.load({ channel: "demo_channel", postId: 10, limit: 5 })
    await cached.load({ channel: "demo_channel", postId: 10, limit: 5 })
    clock = 2000
    await cached.load({ channel: "demo_channel", postId: 10, limit: 5 })
    expect(n).toBe(2)
  })
})

describe("cli", () => {
  let dir: string
  let env: Record<string, string>
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "smc-cli-"))
    env = { SEOMEOW_COMMENTS_STATE: join(dir, "state.json"), SEOMEOW_COMMENTS_SOURCE: "fixture" }
  })

  it("status off by default, demo refuses while off, enable/set/disable/enable keeps the setting", async () => {
    const out: string[] = []
    const log = (s: string) => void out.push(s)
    expect(await main(["status"], env, log)).toBe(0)
    expect(JSON.parse(out.pop()!).enabled).toBe(false)
    expect(await main(["demo", "--out", join(dir, "out")], env, log)).toBe(3)
    expect(out.pop()).toMatch(/extension is off/)
    expect(await main(["enable"], env, log)).toBe(0)
    expect(await main(["set", "show_names", "anonymous"], env, log)).toBe(0)
    expect(await main(["set", "show_names", "nick"], env, log)).toBe(1)
    expect(await main(["hide", "10", "101"], env, log)).toBe(0)
    expect(await main(["disable"], env, log)).toBe(0)
    expect(await main(["enable"], env, log)).toBe(0)
    expect(await main(["status"], env, log)).toBe(0)
    const status = JSON.parse(out.pop()!)
    expect(status.settings.show_names).toBe("anonymous")
    expect(status.hidden).toEqual(["10:101"])
  })

  it("--source fixture runs the whole flow offline: no request leaves the process, posts 10/11/12 give ok/empty/no_discussion", async () => {
    const net = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      throw new Error(`network used: ${String(input)}`)
    })
    try {
      const out: string[] = []
      const log = (s: string) => void out.push(s)
      const offline = { SEOMEOW_COMMENTS_STATE: join(dir, "state.json") }
      expect(await main(["enable"], offline, log)).toBe(0)
      expect(await main(["set", "view", "list"], offline, log)).toBe(0)
      // The exact command from the doc, with the short slug a person types.
      expect(await main(["post", "10", "--source", "fixture"], offline, log)).toBe(0)
      const post = JSON.parse(out.pop()!)
      expect([post.postId, post.view.status, post.view.comments.length]).toEqual([10, "ok", 5])
      expect(post.postUrl).toBe("https://demo-channel.seomeow.com/post/10-first-demo-post")
      expect(post.html).toContain('id="comment-101"')
      expect(await main(["demo", "--source", "fixture", "--posts", "3", "--out", join(dir, "out")], offline, log)).toBe(0)
      expect(out.slice(-4, -1)).toEqual([
        "10-first-demo-post: ok, shown 5, more 7, hidden 3",
        "11-second-demo-post: empty, shown 0, more 0, hidden 0",
        "12-third-demo-post: no_discussion, shown 0, more 0, hidden 0",
      ])
      expect(readFileSync(join(dir, "out", "index.html"), "utf8")).toContain("Demo Channel")
      // Unknown post: a clear 404 from the fixture blog, still offline.
      expect(await main(["post", "99", "--source", "fixture"], offline, log)).toBe(1)
      // The fixtures describe one blog only: --blog with the fixture source is refused.
      expect(await main(["post", "10", "--source", "fixture", "--blog", "demo_channel"], offline, log)).toBe(1)
      expect(out.pop()).toMatch(/runs offline on the bundled demo blog/)
      expect(net).not.toHaveBeenCalled()
    } finally {
      net.mockRestore()
    }
  })

  it("fixtureBlogFetch refuses any host but the fixture blog", async () => {
    const f = fixtureBlogFetch()
    await expect(f("https://alexandr-palchikov.seomeow.com/api/v1/channel")).rejects.toThrow(/no network/)
    expect((await f("https://demo-channel.seomeow.com/api/v1/posts/12")).status).toBe(200)
    expect((await f("https://demo-channel.seomeow.com/api/v1/posts/13-nope")).status).toBe(404)
  })
})
