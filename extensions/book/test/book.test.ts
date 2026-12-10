import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createClient, type PostDetails } from "@seomeow/sdk"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { cdnUrl, sniffImage } from "../src/assets.js"
import { dropTitleBlock, postTitle } from "../src/book.js"
import { chaptersByTags, chaptersByTime, checkModelPlan, planChapters, tagTitle } from "../src/chapters.js"
import { main } from "../src/cli.js"
import { checkEdit, demoClean, editableLeaves, editPost, parseArrayReply } from "../src/edit.js"
import { FIXTURE_BLOG, fixtureBlogFetch, fixtureGetWithBody, fixturePosts, makePng } from "../src/fixtures.js"
import { findChrome, pdfPages } from "../src/print.js"
import { anthropicProvider, chooseProvider, ConfigError, mockProvider, openaiProvider, type Provider, ProviderError } from "../src/providers.js"
import { isForwarded, selectPosts } from "../src/select.js"
import { BookService, ConfirmationNeeded, ExtensionOffError, limitWarnings } from "../src/service.js"
import { defaults, fileStore, Installation, memoryStore, SettingsError } from "../src/state.js"
import { checkEpub, runEpubcheck, wellFormed } from "../src/validate.js"
import { contentToXhtml, escapeXml, safeHref } from "../src/xhtml.js"
import { readZip, writeZip } from "../src/zip.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "book-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const NOW = () => new Date("2026-12-01T10:00:00Z")

/** A "real" provider for tests: records calls, answers with `reply` (default: the input unchanged, "  " squeezed). */
function recording(reply?: (system: string, user: string) => string, calls: string[] = []): Provider & { calls: string[] } {
  return {
    id: "test",
    model: "test-model",
    demo: false,
    calls,
    async complete(system, user) {
      calls.push(user)
      if (reply) return reply(system, user)
      return JSON.stringify((JSON.parse(user) as string[]).map((s) => s.replace(/ {2,}/g, " ").replace(" ,", ",")))
    },
  }
}

function setup(o: { provider?: Provider; calls?: string[]; enable?: boolean; settings?: Record<string, string>; fetch?: typeof fetch; failSearch?: boolean; overrides?: Record<string, PostDetails>; coverFile?: string } = {}) {
  const installation = new Installation(fileStore(join(dir, "state.json")), NOW)
  if (o.enable !== false) installation.enable()
  for (const [k, v] of Object.entries(o.settings ?? { formats: "epub,pdf,print_pdf" })) installation.set(k, v)
  const svc = new BookService({
    blog: FIXTURE_BLOG,
    installation,
    provider: o.provider ?? mockProvider(),
    outDir: join(dir, "out"),
    fetch: o.fetch ?? fixtureBlogFetch({ calls: o.calls, overrides: o.overrides }),
    getWithBody: fixtureGetWithBody({ calls: o.calls, failSearch: o.failSearch, overrides: o.overrides }),
    chrome: null,
    now: NOW,
    coverFile: o.coverFile,
  })
  return { installation, svc }
}

const epubOf = () => readZip(readFileSync(join(dir, "out", "book.epub")))
const entry = (name: string) => epubOf().find((e) => e.name === name)!.data.toString("utf8")
const allChapters = () =>
  epubOf()
    .filter((e) => /^OEBPS\/ch-\d+\.xhtml$/.test(e.name))
    .map((e) => e.data.toString("utf8"))
    .join("\n")

describe("happy path: a book from the made-up blog", () => {
  it("builds a valid EPUB and print HTML, without ads and hidden posts", async () => {
    const calls: string[] = []
    const { svc } = setup({ calls })
    const r = await svc.build()
    expect(r.posts).toBe(4)
    expect(r.excluded).toMatchObject({ ads: 2, violation: 1, forwarded: "not marked in the public API" })
    expect(r.epub_check?.ok).toBe(true)
    expect(r.epub_check?.errors).toEqual([])
    expect(r.outputs.map((o) => o.file)).toEqual(["book.epub", "book.html", "book-print.html"])
    expect(r.not_done.join(" ")).toMatch(/no headless Chromium/)
    expect(r.not_done.join(" ")).toMatch(/B1/)
    const text = allChapters()
    expect(text).not.toContain("Купите курс")
    expect(text).not.toContain("Партнёрский материал")
    expect(text).not.toContain("скрыт модерацией")
    for (const f of ["book.epub", "book.html", "book-print.html", "cover.svg", "report.json", "images/avatar.png"]) expect(existsSync(join(dir, "out", f))).toBe(true)
    // the internal address in an Image node is never requested
    expect(calls.some((c) => c.includes("169.254.169.254"))).toBe(false)
    expect(calls.every((c) => c.startsWith(FIXTURE_BLOG))).toBe(true)
  })

  it("lays the EPUB out by the rules: mimetype, package, nav, cover, chapters", async () => {
    await setup().svc.build()
    const entries = epubOf()
    expect(entries[0]).toMatchObject({ name: "mimetype", method: 0, extraLength: 0, offset: 0 })
    expect(entries[0]!.data.toString()).toBe("application/epub+zip")
    const opf = entry("OEBPS/content.opf")
    expect(opf).toMatch(/<dc:identifier id="uid">urn:uuid:[0-9a-f-]{36}<\/dc:identifier>/)
    expect(opf).toContain("<dc:title>Демо-канал автора</dc:title>")
    expect(opf).toContain("<dc:language>ru</dc:language>")
    expect(opf).toContain('<meta property="dcterms:modified">2026-12-01T10:00:00Z</meta>')
    expect(opf).toContain('properties="cover-image"')
    expect(opf).toContain('media-type="image/svg+xml"')
    const nav = entry("OEBPS/nav.xhtml")
    expect(nav).toContain('epub:type="toc"')
    expect(nav).toContain("Книги")
    expect(nav).toContain("Разное")
    expect(entry("OEBPS/colophon.xhtml")).toContain("Книга собрана из 4 постов канала")
    expect(entry("OEBPS/colophon.xhtml")).toContain("демо-режим без модели")
    expect(entry("OEBPS/title.xhtml")).toContain("Посты канала t.me/demo_book_channel")
  })

  it("escapes text, keeps links safe, links posts inside the book and drops a title repeated as the first line", async () => {
    await setup().svc.build()
    const text = allChapters()
    expect(text).toContain("Строка &lt;script&gt;alert(1)&lt;/script&gt;")
    expect(text).not.toMatch(/<script/)
    expect(text).not.toContain('href="javascript:')
    expect(text).toContain(" опасная ссылка")
    // the link points at the place of post 1 in this book (its anchor follows its title)
    const anchor = /<section id="(post-\d+)">\n<h2>Первый пост канала\.<\/h2>/.exec(text)![1]
    expect(text).toMatch(new RegExp(`<a href="ch-00\\d\\.xhtml#${anchor}">в первом посте</a>`))
    expect(text).toContain('<a href="https://example.com/about">на сайте</a>')
    expect(text).toContain('<a href="mailto:author@example.com">author@example.com</a>')
    expect(text).toContain("Совет первый: пишите каждый день.<br/>Совет второй")
    expect(text).toContain("<blockquote><p>Читать - значит думать чужой головой.</p></blockquote>")
    expect(text).toContain("<pre>const book = await build()\nconsole.log(book.pages)</pre>")
    expect(text).toContain("<h2>Первый пост канала.</h2>")
    expect(text.match(/Первый пост канала\./g)!.length).toBe(1)
    // images: from the blog's CDN only, inside the file, the same image once
    expect(text.match(/<img src="images\/img-00\d\.png"/g)!.length).toBe(3)
    expect(epubOf().filter((e) => e.name.startsWith("OEBPS/images/img-")).length).toBe(2)
    const html = readFileSync(join(dir, "out", "book.html"), "utf8")
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("size: A5")
    expect(html).toContain('<span class="url">(https://example.com/about)</span>')
    expect(readFileSync(join(dir, "out", "book-print.html"), "utf8")).toContain("size: 154mm 216mm")
  })

  it("orders chapters by month when asked, with no model", async () => {
    const r = await setup({ settings: { structure: "chronological", formats: "epub" } }).svc.build()
    expect(r.plan.method).toBe("chronological")
    expect(r.plan.chapters.map((c) => c.title)).toEqual(["Январь 2026", "Февраль 2026", "Март 2026", "Апрель 2026"])
    expect(r.outputs.map((o) => o.file)).toEqual(["book.epub"])
  })

  it("takes posts by tags (at least one, no repeats) and by period", async () => {
    const byTags = await setup({ settings: { "scope.tags": "knigi,mysli" } }).svc.estimate()
    expect(byTags).toMatchObject({ via: "tags", posts: 3, excluded: { ads: 1 } })
    rmSync(join(dir, "state.json"))
    const calls: string[] = []
    const period = await setup({ calls, settings: { "scope.from": "2026-02-01", "scope.to": "2026-03-31" } }).svc.estimate()
    expect(period).toMatchObject({ via: "search", posts: 2, excluded: { ads: 2, violation: 1 } })
    expect(calls.some((c) => c.includes("/posts/search") && c.includes('"Between"'))).toBe(true)
  })

  it("falls back to listing when search fails, and still applies the period", async () => {
    const r = await setup({ failSearch: true, settings: { "scope.from": "2026-03-01" } }).svc.estimate()
    expect(r.via).toBe("list-after-search-error")
    expect(r.posts).toBe(2)
    expect(r.excluded.out_of_period).toBe(3)
  })

  it("leaves out a post with a forward mark once the API has one", async () => {
    const fwd = { ...fixturePosts()[1]!, forwarded: true } as PostDetails
    const r = await setup({ overrides: { "2": fwd } }).svc.estimate()
    expect(r.excluded.forwarded).toBe(1)
    expect(r.posts).toBe(3)
    expect(isForwarded(fixturePosts()[0]!)).toBeUndefined()
  })

  it("uses an uploaded cover (checked by its bytes)", async () => {
    const file = join(dir, "my-cover.jpg")
    writeFileSync(file, makePng(30, 40, [1, 2, 3]))
    const r = await setup({ settings: { cover: "upload", formats: "epub" }, coverFile: file }).svc.build()
    expect(r.cover).toBe("upload")
    expect(entry("OEBPS/content.opf")).toContain('href="images/cover.png" media-type="image/png" properties="cover-image"')
    expect(r.epub_check?.ok).toBe(true)
  })
})

describe("disabled, re-enabled, settings", () => {
  it("is off by default: nothing is fetched or built (exit 3)", async () => {
    const calls: string[] = []
    const { svc } = setup({ enable: false, calls })
    await expect(svc.build()).rejects.toBeInstanceOf(ExtensionOffError)
    await expect(svc.estimate()).rejects.toBeInstanceOf(ExtensionOffError)
    expect(calls).toEqual([])
    const out: string[] = []
    const code = await main(["build", "--source", "fixture"], { SEOMEOW_BOOK_DATA: dir, SEOMEOW_BOOK_OUT: join(dir, "o") }, (s) => out.push(s), { chrome: null })
    expect(code).toBe(3)
    expect(out.join("\n")).toContain("Nothing was fetched or built")
    expect(existsSync(join(dir, "o"))).toBe(false)
  })

  it("off keeps the settings and the built book; on again builds with the same settings", async () => {
    const { installation, svc } = setup({ settings: { structure: "chronological", editing: "as_is", formats: "epub" } })
    await svc.build()
    installation.disable()
    await expect(svc.build()).rejects.toBeInstanceOf(ExtensionOffError)
    expect(existsSync(join(dir, "out", "book.epub"))).toBe(true)
    expect(installation.raw()).toEqual({ structure: "chronological", editing: "as_is", formats: ["epub"] })
    installation.enable()
    const again = new Installation(fileStore(join(dir, "state.json")))
    expect(again.enabled).toBe(true)
    expect(again.settings()).toMatchObject({ structure: "chronological", editing: "as_is", formats: ["epub"] })
    const r = await svc.build()
    expect(r.plan.method).toBe("chronological")
    expect(r.edits).toEqual({ as_is: 4 })
  })

  it("checks settings with the manifest's own schema", () => {
    const inst = new Installation(memoryStore())
    expect(defaults()).toMatchObject({ structure: "thematic", editing: "light", formats: ["pdf", "epub"], cover: "auto", language: "source" })
    expect(() => inst.set("formats", "")).toThrow(SettingsError)
    expect(() => inst.set("formats", "docx")).toThrow(SettingsError)
    expect(() => inst.set("language", "Russian")).toThrow(SettingsError)
    expect(() => inst.set("editing", "heavy")).toThrow(SettingsError)
    expect(() => inst.set("nope", "1")).toThrow(/unknown setting/)
    inst.set("scope.from", "2026-05-01")
    expect(() => inst.set("scope.to", "2026-01-01")).toThrow(/after scope.to/)
    expect(inst.set("scope.tags", "a, b")).toEqual(["a", "b"])
    inst.unset("scope.tags")
    expect(inst.raw()).toEqual({ scope: { from: "2026-05-01" } })
  })

  it("refuses another language and an upload cover without a file", async () => {
    await expect(setup({ settings: { language: "en" } }).svc.build()).rejects.toThrow(/translate/)
    rmSync(join(dir, "state.json"))
    await expect(setup({ settings: { cover: "upload" } }).svc.build()).rejects.toThrow(/--cover-file/)
  })
})

describe("errors", () => {
  it("a broken blog gives exit 1 with the reason", async () => {
    const out: string[] = []
    const env = { SEOMEOW_BOOK_DATA: dir, SEOMEOW_BOOK_OUT: join(dir, "o") }
    expect(await main(["enable", "--source", "fixture"], env, () => {})).toBe(0)
    const code = await main(["build", "--source", "fixture"], env, (s) => out.push(s), { chrome: null, fetch: fixtureBlogFetch({ fail: { "/api/v1/channel": 500 } }) })
    expect(code).toBe(1)
    expect(out.join("\n")).toMatch(/blog error: .*HTTP 500/)
  })

  it("no posts in the period: exit 1, no files", async () => {
    await expect(setup({ settings: { "scope.from": "2030-01-01" } }).svc.build()).rejects.toThrow(/no posts match/)
    expect(existsSync(join(dir, "out"))).toBe(false)
  })

  it("a post that fails to load is reported, the book is still built", async () => {
    const base = fixtureBlogFetch({ fail: { "/api/v1/posts/7-kod-i-kontakty": 500 } })
    const r = await setup({ fetch: base }).svc.build()
    expect(r.excluded.failed).toBe(1)
    expect(r.posts).toBe(3)
  })

  it("never wipes a folder it did not write", async () => {
    mkdirSync(join(dir, "out"))
    writeFileSync(join(dir, "out", "thesis.docx"), "mine")
    await expect(setup().svc.build()).rejects.toThrow(/not empty/)
    expect(readFileSync(join(dir, "out", "thesis.docx"), "utf8")).toBe("mine")
  })

  it("usage errors give exit 2", async () => {
    const env = { SEOMEOW_BOOK_DATA: dir }
    expect(await main(["set", "formats", "docx"], env, () => {})).toBe(2)
    expect(await main(["build", "--source", "nowhere"], env, () => {})).toBe(2)
    expect(await main(["build", "--blog", "http://example.com"], env, () => {})).toBe(1)
    expect(await main(["frobnicate"], env, () => {})).toBe(2)
  })
})

describe("no key: demo mode; a key: confirmation, checks and budget", () => {
  it("without a key the provider is the labelled mock, and status says so", async () => {
    expect(chooseProvider({}).demo).toBe(true)
    expect(chooseProvider({ OPENAI_API_KEY: "sk-test" }).id).toBe("openai")
    expect(chooseProvider({ ANTHROPIC_API_KEY: "k" }).id).toBe("anthropic")
    expect(() => chooseProvider({ SEOMEOW_BOOK_PROVIDER: "gpt" })).toThrow(ConfigError)
    const out: string[] = []
    await main(["status"], { SEOMEOW_BOOK_DATA: dir }, (s) => out.push(s), { chrome: null })
    expect(out.join("\n")).toContain("off (default)")
    expect(out.join("\n")).toContain("demo mode, no key")
  })

  it("the demo edit only squeezes spaces and says it is a demo", async () => {
    const r = await setup().svc.build()
    expect(r.edits).toEqual({ demo: 4 })
    expect(allChapters()).toContain("Здесь я пишу о том, что делаю каждый день.")
    expect(demoClean("a  b , c :)")).toBe("a b, c :)")
  })

  it("a real model needs --confirm (exit 4) and is not called before it", async () => {
    const p = recording()
    await expect(setup({ provider: p }).svc.build()).rejects.toBeInstanceOf(ConfirmationNeeded)
    expect(p.calls).toEqual([])
    expect(existsSync(join(dir, "out"))).toBe(false)
    const out: string[] = []
    const code = await main(["demo"], { SEOMEOW_BOOK_OUT: join(dir, "o") }, (s) => out.push(s), { chrome: null, provider: recording() })
    expect(code).toBe(4)
    expect(out.join("\n")).toMatch(/sends about \d+ characters/)
  })

  it("with --confirm the model edits only text leaves, and its plan is used when it passes", async () => {
    const plan = (n: number) => JSON.stringify({ chapters: [{ title: "Всё", posts: Array.from({ length: n }, (_, i) => i) }] })
    const p = recording((system, user) => (system.includes("group") ? plan((JSON.parse(user) as unknown[]).length) : JSON.stringify((JSON.parse(user) as string[]).map((s) => s.replace(/ {2,}/g, " ")))))
    const r = await setup({ provider: p }).svc.build({ confirm: true })
    expect(r.edits.edited).toBe(1)
    expect(r.edits.unchanged).toBe(3)
    expect(r.plan.method).toBe("tags") // fewer than 6 posts: no model plan
    const sent = p.calls.join("\n")
    expect(sent).not.toContain("example.com")
    expect(sent).not.toContain("wc -w")
    expect(sent).not.toContain("author@example.com")
    expect(entry("OEBPS/colophon.xhtml")).toContain("Редактура: модель test-model")
  })

  it("rejects a reply that changes numbers, adds an address, changes length or the count", async () => {
    const orig = ["За год 24 книги, ", "1300 страниц."]
    expect(checkEdit(orig, ["За год 25 книг, ", "1300 страниц."], "light")).toBe("numbers changed")
    expect(checkEdit(orig, ["За год 24 книги, ", "1300 страниц https://spam.example."], "light")).toMatch(/address/)
    expect(checkEdit(orig, ["24", "1300"], "light")).toMatch(/length/)
    expect(checkEdit(orig, ["За год 24 книги,", " 1300 страниц."], "light")).toBeNull()
    expect(() => parseArrayReply('["a"]', 2)).toThrow(/expected 2/)
    expect(parseArrayReply('Here: ["a","b"]', 2)).toEqual(["a", "b"])
    const tree = structuredClone(fixturePosts()[1]!.content)
    const before = JSON.stringify(tree)
    const bad = recording((_s, user) => JSON.stringify((JSON.parse(user) as string[]).map((s) => s.replace("24", "25"))))
    const out = await editPost(tree, "light", bad, "ru", { left: 10_000 })
    expect(out).toMatchObject({ status: "rejected", reason: "numbers changed" })
    expect(bad.calls.length).toBe(2)
    expect(JSON.stringify(tree)).toBe(before)
  })

  it("stops editing at the character budget and leaves the rest as is", async () => {
    const p = recording()
    const budget = { left: 50 }
    const tree = structuredClone(fixturePosts()[1]!.content)
    expect(await editPost(tree, "light", p, "ru", budget)).toMatchObject({ status: "budget" })
    expect(p.calls).toEqual([])
    expect(await editPost(tree, "as_is", p, "ru", budget)).toMatchObject({ status: "as_is" })
  })

  it("a provider error leaves the original with the reason", async () => {
    const p: Provider = { id: "x", model: "x", demo: false, complete: async () => Promise.reject(new ProviderError("HTTP 401")) }
    const tree = structuredClone(fixturePosts()[0]!.content)
    expect(await editPost(tree, "deep", p, "ru", { left: 10_000 })).toMatchObject({ status: "failed", reason: "HTTP 401" })
  })
})

describe("providers", () => {
  it("openai: posts to the endpoint, maps 401 and refuses plain http to a remote host", async () => {
    const seen: { url: string; body: string; auth: string | null }[] = []
    const ok = openaiProvider({
      apiKey: "sk-test",
      fetch: (async (url: URL, init: RequestInit) => {
        seen.push({ url: String(url), body: String(init.body), auth: new Headers(init.headers).get("authorization") })
        return new Response(JSON.stringify({ choices: [{ message: { content: '["x"]' } }] }))
      }) as unknown as typeof fetch,
    })
    expect(await ok.complete("sys", '["a"]')).toBe('["x"]')
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/chat/completions")
    expect(seen[0]!.auth).toBe("Bearer sk-test")
    const denied = openaiProvider({ apiKey: "bad", fetch: (async () => new Response("no", { status: 401 })) as unknown as typeof fetch })
    await expect(denied.complete("s", "u")).rejects.toThrow(/rejected the key/)
    expect(() => openaiProvider({ apiKey: "k", baseUrl: "http://example.com/v1", model: "m" })).toThrow(ConfigError)
    expect(() => openaiProvider({ baseUrl: "http://127.0.0.1:1234/v1", model: "local" })).not.toThrow()
    expect(() => openaiProvider({})).toThrow(/OPENAI_API_KEY/)
  })

  it("anthropic: uses the injected client and maps a refusal", async () => {
    const p = anthropicProvider({ apiKey: "k", client: { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "[]" }] }) } } } })
    expect(await p.complete("s", "u")).toBe("[]")
    const r = anthropicProvider({ apiKey: "k", client: { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } } })
    await expect(r.complete("s", "u")).rejects.toThrow(/declined/)
    expect(() => anthropicProvider({ apiKey: "" })).toThrow(ConfigError)
  })
})

describe("chapters", () => {
  const posts = fixturePosts().filter((p) => !p.moderation.length)
  it("by month, by year over the limit", () => {
    expect(chaptersByTime(posts, "ru").map((c) => c.title)).toEqual(["Январь 2026", "Февраль 2026", "Март 2026", "Апрель 2026"])
    expect(chaptersByTime(posts, "en", 2).map((c) => c.title)).toEqual(["2026"])
  })
  it("by tags: same names are one topic, camel case split, small groups to Other", () => {
    expect(tagTitle("#РазмышленияВслух")).toBe("Размышления вслух")
    const twin = posts.map((p, i) => (i === 0 ? { ...p, tags: [{ type: "OTHER" as const, slug: "o-knigi", displayName: "книги" }] } : p))
    const ch = chaptersByTags(twin, "ru")
    expect(ch.map((c) => c.title)).toEqual(["Книги", "Разное"])
    expect(ch[0]!.posts.length).toBe(3)
  })
  it("a model plan is checked: every post once, known ids, short titles", async () => {
    expect(checkModelPlan({ chapters: [{ title: "A", posts: [0, 1] }] }, [0, 1])).toBeNull()
    expect(checkModelPlan({ chapters: [{ title: "A", posts: [0, 0] }] }, [0, 1])).toMatch(/two chapters/)
    expect(checkModelPlan({ chapters: [{ title: "A", posts: [0, 7] }] }, [0, 1])).toMatch(/unknown/)
    expect(checkModelPlan({ chapters: [{ title: "A", posts: [0] }] }, [0, 1])).toMatch(/no chapter/)
    expect(checkModelPlan({ chapters: [{ title: "x".repeat(81), posts: [0, 1] }] }, [0, 1])).toMatch(/80/)
    const many = Array.from({ length: 8 }, (_, i) => ({ ...posts[i % posts.length]!, slug: `${i}-p`, createdAt: `2026-0${(i % 8) + 1}-01T00:00:00Z` }))
    const good = recording(() => JSON.stringify({ chapters: [{ title: "Первая", posts: [0, 1, 2, 3] }, { title: "Вторая", posts: [4, 5, 6, 7] }] }))
    expect((await planChapters(many, "thematic", "ru", good)).method).toBe("model")
    const bad = recording(() => '{"chapters":[{"title":"Одна","posts":[0]}]}')
    const fallback = await planChapters(many, "thematic", "ru", bad)
    expect(fallback.method).toBe("tags-after-model-error")
    expect(bad.calls.length).toBe(2)
    const sent = bad.calls[0]!
    expect(sent).not.toContain("Совет первый") // titles and tags only, never the texts
  })
})

describe("building blocks", () => {
  it("zip: mimetype first, stored, readable, crc checked", () => {
    const z = writeZip([{ name: "mimetype", data: "application/epub+zip", compress: false }, { name: "a.txt", data: "hello hello hello" }])
    const e = readZip(z)
    expect(e.map((x) => [x.name, x.method])).toEqual([["mimetype", 0], ["a.txt", 8]])
    expect(e[1]!.data.toString()).toBe("hello hello hello")
    const broken = Buffer.from(z)
    broken[94] = broken[94]! ^ 0xff // inside the deflated data of a.txt
    expect(() => readZip(broken)).toThrow()
  })

  it("structure check catches broken books", () => {
    expect(wellFormed("<p>a<br/>b</p>")).toBeNull()
    expect(wellFormed("<p>a<b>b</p>")).toMatch(/closes/)
    expect(wellFormed("<p>a & b</p>")).toMatch(/stray/)
    expect(wellFormed("<p><br></p>")).toMatch(/self-closed/)
    // Comments are skipped whole; an unclosed or split comment is not quietly accepted.
    expect(wellFormed("<p>a<!-- <b> & </i> -->b</p>")).toBeNull()
    expect(wellFormed("<p>a<!-- never closed</p>")).toMatch(/stray "<"/)
    expect(wellFormed("<p><!<!-- x -->-- y --></p>")).toMatch(/stray "<"/)
    expect(wellFormed("<p>a<!---->b</p>")).toBeNull()
    const bad = writeZip([{ name: "META-INF/container.xml", data: "<container/>" }, { name: "mimetype", data: "application/epub+zip" }])
    const r = checkEpub(bad)
    expect(r.ok).toBe(false)
    expect(r.errors.join(" ")).toMatch(/mimetype is not the first entry/)
    expect(checkEpub(Buffer.from("nope")).ok).toBe(false)
  })

  it("xhtml: escaping, forbidden characters, safe links, blocks lifted out of paragraphs", () => {
    expect(escapeXml('a<b>&"\u0001')).toBe("a&lt;b&gt;&amp;&quot;")
    expect(safeHref("javascript:alert(1)")).toBeNull()
    expect(safeHref("https://user:pw@example.com")).toBeNull()
    expect(safeHref("tg://resolve")).toBeNull()
    const html = contentToXhtml({ type: "Block", content: [{ type: "Paragraph", content: [{ type: "Text", text: "до" }, { type: "Blockquote", content: [{ type: "Text", text: "цитата" }] }, { type: "Text", text: "после" }] }] })
    expect(html).toBe("<p>до</p>\n<blockquote><p>цитата</p></blockquote>\n<p>после</p>")
    expect(wellFormed(`<div>${html}</div>`)).toBeNull()
    expect(contentToXhtml({ type: "Block", content: [{ type: "Image", url: "/cdn/m/1/p.png" }] })).toBe("")
  })

  it("titles: first line, at most 100 characters; the repeated first line is dropped", () => {
    const p = fixturePosts()[0]!
    expect(postTitle(p)).toEqual({ title: "Первый пост канала.", truncated: false })
    expect(postTitle({ ...p, title: `${"слово ".repeat(30)}конец` }).title.length).toBeLessThanOrEqual(103)
    expect(postTitle({ ...p, title: "Строка один\nстрока два" })).toEqual({ title: "Строка один", truncated: true })
    const dropped = dropTitleBlock(p.content, "Первый пост канала")
    expect(dropped.content!.length).toBe(p.content.content!.length - 1)
    expect(dropped.content![0]!.type).toBe("Image")
    // an edited first line is still recognised: the check runs on the original
    const edited = structuredClone(p.content)
    edited.content![1]!.content![0]!.content![0]!.text = "Первый пост канала!"
    expect(dropTitleBlock(edited, "Первый пост канала.", p.content).content!.length).toBe(p.content.content!.length - 1)
  })

  it("images: blog CDN only, type by bytes", () => {
    expect(cdnUrl(FIXTURE_BLOG, "/cdn/m/1/p.jpg")).toBe(`${FIXTURE_BLOG}/cdn/m/1/p.jpg`)
    expect(cdnUrl(FIXTURE_BLOG, "http://169.254.169.254/latest")).toBeNull()
    expect(cdnUrl(FIXTURE_BLOG, "https://evil.example/cdn/m/1.jpg")).toBeNull()
    expect(cdnUrl(FIXTURE_BLOG, "/api/v1/channel")).toBeNull()
    expect(sniffImage(makePng(1, 1, [0, 0, 0]))).toBe("image/png")
    expect(sniffImage(Buffer.from("<svg"))).toBeNull()
  })

  it("editable leaves skip code, links' targets and mentions", () => {
    const leaves = editableLeaves(fixturePosts()[6]!.content).map((l) => l.text)
    expect(leaves).not.toContain("author@example.com")
    expect(leaves).not.toContain("@demo_author")
    expect(leaves.join("")).not.toContain("console.log")
  })

  it("selection via the SDK client sorts oldest first", async () => {
    const client = createClient({ channel: FIXTURE_BLOG, fetch: fixtureBlogFetch(), getWithBody: fixtureGetWithBody() })
    const sel = await selectPosts(client, {}, { maxPosts: 2 })
    expect(sel.posts.map((p) => p.slug)).toEqual(["1-pervyy-post", "2-o-knigakh"])
    expect(sel.truncated).toBe(true)
  })
})

const chrome = findChrome(process.env)
describe.skipIf(!chrome || process.env.SEOMEOW_BOOK_SKIP_CHROME === "1")("with a headless Chromium", () => {
  it("renders the PNG cover and A5 and bleed PDFs", async () => {
    const installation = new Installation(memoryStore(), NOW)
    installation.enable()
    installation.set("formats", "epub,pdf,print_pdf")
    const svc = new BookService({ blog: FIXTURE_BLOG, installation, provider: mockProvider(), outDir: join(dir, "out"), fetch: fixtureBlogFetch(), getWithBody: fixtureGetWithBody(), chrome, now: NOW })
    const r = await svc.build()
    expect(r.cover).toBe("png")
    const pdf = readFileSync(join(dir, "out", "book.pdf"))
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-")
    expect(pdfPages(pdf)).toBeGreaterThan(3)
    expect(pdf.toString("latin1")).toMatch(/\/MediaBox \[0 0 4(19|20)[.\d]* 59[45][.\d]*\]/)
    expect(readFileSync(join(dir, "out", "book-print.pdf")).toString("latin1")).toMatch(/\/MediaBox \[0 0 43[67][.\d]* 61[12][.\d]*\]/)
    expect(r.epub_check?.ok).toBe(true)
  }, 180_000)
})

describe.skipIf(!process.env.SEOMEOW_BOOK_EPUBCHECK)("EPUBCheck", () => {
  it("finds no errors in the demo book", async () => {
    await setup().svc.build()
    const r = runEpubcheck(join(dir, "out", "book.epub"), process.env.SEOMEOW_BOOK_EPUBCHECK)
    expect(r.output).toContain("No errors or warnings detected")
    expect(r.ok).toBe(true)
  }, 120_000)
})

describe("limits are never silent", () => {
  it("a cut book says so: the first N of M in the build summary, the estimate, report.json and the book", async () => {
    const env = { SEOMEOW_BOOK_DATA: dir, SEOMEOW_BOOK_OUT: join(dir, "o") }
    expect(await main(["enable", "--source", "fixture"], env, () => {})).toBe(0)
    expect(await main(["set", "formats", "epub", "--source", "fixture"], env, () => {})).toBe(0)
    const est: string[] = []
    expect(await main(["estimate", "--source", "fixture", "--max-posts", "2"], env, (l) => est.push(l), { chrome: null })).toBe(0)
    expect(est.join("\n")).toContain("warning: the book holds the first 2 of 4 matching posts (the earliest; limit 2, --max-posts): narrow the period or tags")
    const out: string[] = []
    expect(await main(["build", "--source", "fixture", "--max-posts", "2"], env, (l) => out.push(l), { chrome: null, now: NOW })).toBe(0)
    expect(out[0]).toMatch(/^book: 2 of 4 matching posts/)
    expect(out.at(-1)).toContain("warning: the book holds the first 2 of 4 matching posts")
    const reportPath = out.find((l) => l.startsWith("report: "))!.slice("report: ".length)
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as { truncated: boolean; matched: number; posts: number; warnings: string[] }
    expect(report).toMatchObject({ truncated: true, matched: 4, posts: 2 })
    expect(report.warnings[0]).toContain("first 2 of 4")
    const book = readZip(readFileSync(reportPath.replace(/report\.json$/, "book.epub")))
      .map((e) => e.data.toString("utf8"))
      .join("\n")
    expect(book).toContain("В книге первые 2 из 4 подходящих постов (самые ранние).")
  })

  it("a book with every matching post has no warning", async () => {
    const r = await setup({ settings: { formats: "epub" } }).svc.build()
    expect(r).toMatchObject({ truncated: false, matched: 4, list_complete: true, warnings: [] })
  })

  it("a listing stopped at its page limit says so", async () => {
    const client = createClient({ channel: FIXTURE_BLOG, fetch: fixtureBlogFetch(), getWithBody: fixtureGetWithBody() })
    const full = await selectPosts(client, {}, { pageSize: 2, maxPages: 10 })
    expect(full).toMatchObject({ candidates: 7, list_complete: true })
    const cut = await selectPosts(client, {}, { pageSize: 2, maxPages: 1, maxPosts: 1 })
    expect(cut).toMatchObject({ candidates: 2, list_complete: false, truncated: true })
    const w = limitWarnings(cut)
    expect(w[0]).toContain("of at least")
    expect(w[1]).toBe("the post list stopped after 1 pages (2 posts): posts beyond that were not looked at; narrow the period or tags, or raise --max-pages")
  })
})

describe("the previous book is kept until a new one is finished", () => {
  it("reads a cover kept in the previous build's folder, and replaces the folder only after success", async () => {
    await setup({ settings: { formats: "epub" } }).svc.build()
    const cover = join(dir, "out", "cover-fixed.png")
    writeFileSync(cover, makePng(30, 40, [9, 9, 9]))
    rmSync(join(dir, "state.json"))
    const r = await setup({ settings: { cover: "upload", formats: "epub" }, coverFile: cover }).svc.build()
    expect(r.cover).toBe("upload")
    expect(readZip(readFileSync(join(dir, "out", "book.epub"))).find((e) => e.name === "OEBPS/images/cover.png")?.data.equals(makePng(30, 40, [9, 9, 9]))).toBe(true)
    expect(readdirSync(dir).filter((f) => f.includes(".building-") || f.includes(".previous-"))).toEqual([])
  })

  it("a build that fails (missing cover, broken network) leaves the previous book untouched", async () => {
    await setup({ settings: { formats: "epub" } }).svc.build()
    const before = readFileSync(join(dir, "out", "book.epub"))
    rmSync(join(dir, "state.json"))
    await expect(setup({ settings: { cover: "upload", formats: "epub" }, coverFile: join(dir, "gone.png") }).svc.build()).rejects.toThrow(/--cover-file .*ENOENT/)
    rmSync(join(dir, "state.json"))
    const down = (async () => {
      throw new TypeError("fetch failed: network is down")
    }) as unknown as typeof fetch
    await expect(setup({ settings: { formats: "epub" }, fetch: down }).svc.build()).rejects.toThrow(/network is down/)
    expect(readFileSync(join(dir, "out", "book.epub")).equals(before)).toBe(true)
    expect(existsSync(join(dir, "out", "report.json"))).toBe(true)
    expect(readdirSync(dir).filter((f) => f.includes(".building-"))).toEqual([])
  })
})
