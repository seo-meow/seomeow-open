import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createClient } from "@seomeow/sdk"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { ask, indexFor, systemPrompt } from "../src/answer.js"
import { chooseBlog, main } from "../src/cli.js"
import { parseDotEnv, withDotEnv } from "../src/env.js"
import { collectCorpus, type Corpus, telegramPostId } from "../src/corpus.js"
import { FIXTURE_BLOG, FIXTURE_TG, fixtureBlogFetch, fixtureTelegramFetch, scriptedProvider } from "../src/fixtures.js"
import { chooseProvider, mockProvider, type Provider, ProviderError } from "../src/providers.js"
import { Bm25Index, canonical } from "../src/rank.js"
import { buildReport, plural, renderHtml, renderMarkdown } from "../src/report.js"
import { chatPage, startServer } from "../src/server.js"
import { AvatarService, BlogError, ExtensionOffError, NotBuiltError } from "../src/service.js"
import { defaults, fileStore, Installation, memoryStore, SettingsError } from "../src/state.js"
import { stem, terms } from "../src/text.js"
import { parseModelAnswer, resolveSlug, verifyAnswer } from "../src/verify.js"
import { parseCount, parsePreviewPage, telegramViews } from "../src/views.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "avatar-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const NOW = () => new Date("2026-12-01T10:00:00Z")

function setup(o: { provider?: Provider; calls?: string[]; enable?: boolean; fetch?: typeof fetch; settings?: Record<string, string> } = {}) {
  const installation = new Installation(fileStore(join(dir, "state.json")), NOW)
  if (o.enable !== false) installation.enable()
  for (const [k, v] of Object.entries(o.settings ?? {})) installation.set(k, v)
  const service = new AvatarService({
    blog: FIXTURE_BLOG,
    installation,
    provider: o.provider ?? mockProvider(),
    dataDir: join(dir, "data"),
    outDir: join(dir, "out"),
    fetch: o.fetch ?? fixtureBlogFetch({ calls: o.calls }),
    now: NOW,
  })
  return { installation, service }
}

async function corpus(): Promise<Corpus> {
  return collectCorpus(createClient({ channel: FIXTURE_BLOG, fetch: fixtureBlogFetch() }), { now: NOW })
}

const answer = (o: Record<string, unknown>) => JSON.stringify({ found: true, answer: "Продвигать блог стоит заголовками и регулярными постами.", sources: ["106-prodvizhenie-bloga"], quotes: [], ...o })

describe("words and search", () => {
  it("stems meet across forms, stop words drop out, a question of stop words finds nothing", () => {
    expect(stem("блога")).toBe(stem("блог"))
    expect(stem("продвигать")).toBe(stem("продвижение"))
    expect(terms("Как и что это?")).toEqual([])
    const idx = indexFor({ posts: [] } as unknown as Corpus)
    expect(idx.search("как и что")).toEqual([])
  })

  it("BM25 finds the post about promoting a blog first, with a snippet, and is deterministic on ties", async () => {
    const c = await corpus()
    const hits = indexFor(c).search("как продвигать блог в поиске", 3)
    expect(hits[0]!.slug).toBe("106-prodvizhenie-bloga")
    expect(hits[0]!.snippet).toMatch(/Продвигать блог/)
    const tie = new Bm25Index([
      { slug: "b", text: "кофе", createdAt: "2026-01-01T00:00:00Z" },
      { slug: "a", text: "кофе", createdAt: "2026-01-01T00:00:00Z" },
      { slug: "c", text: "кофе", createdAt: "2026-02-01T00:00:00Z" },
    ]).search("кофе")
    expect(tie.map((h) => h.slug)).toEqual(["c", "a", "b"])
  })

  it("canonical text makes quotes, dashes, ё and spaces uniform", () => {
    expect(canonical("«Ёлка» —  идёт…")).toBe(canonical('"елка" - идет...'))
  })
})

describe("collecting posts through the public API", () => {
  it("leaves out ads (ADS, USER_ADS) and hidden posts, oldest first, with the Telegram number", async () => {
    const c = await corpus()
    expect(c.posts.map((p) => p.slug)).not.toContain("105-reklama-kursa")
    expect(c.excluded).toMatchObject({ ads: expect.arrayContaining(["105-reklama-kursa", "107-partnerskiy"]), violation: ["109-skrytyy"] })
    expect(c.posts).toHaveLength(13)
    expect(c.posts[0]!.slug).toBe("101-zachem-blog")
    expect(c.posts[0]!.url).toBe(`${FIXTURE_BLOG}/post/101-zachem-blog`)
    expect(c.posts[0]!.tgId).toBe(101)
    expect(telegramPostId("121")).toBe(121)
    expect(telegramPostId("abc")).toBeNull()
    expect(c.channel.telegram).toBe(FIXTURE_TG)
  })

  it("names the cut when there are more posts than max_posts (the newest are kept)", async () => {
    const c = await collectCorpus(createClient({ channel: FIXTURE_BLOG, fetch: fixtureBlogFetch() }), { maxPosts: 5, pageSize: 4 })
    expect(c.truncated).toBe(true)
    expect(c.listed).toBe(16)
    expect(c.posts.at(-1)!.slug).toBe("116-itogi-oseni")
    const r = await buildReport(c, { kinds: ["tone"] })
    expect(r.notes.join(" ")).toMatch(/последние 5 из 16 постов/)
  })
})

describe("on, off and settings", () => {
  it("is off by default: nothing is fetched, answered or built", async () => {
    const calls: string[] = []
    const { service } = setup({ enable: false, calls })
    await expect(service.ask("блог")).rejects.toBeInstanceOf(ExtensionOffError)
    await expect(service.report()).rejects.toBeInstanceOf(ExtensionOffError)
    await expect(service.refresh()).rejects.toBeInstanceOf(ExtensionOffError)
    expect(calls).toEqual([])
    expect(defaults()).toEqual({ visibility: "private", sources: ["posts"], analysis_reports: ["themes", "tone", "evolution", "resonance", "ideas"], persona_strictness: "close_to_author" })
  })

  it("off and on again keeps the settings and the saved posts (no new fetch)", async () => {
    const calls: string[] = []
    const { installation, service } = setup({ calls, settings: { persona_strictness: "assistant", analysis_reports: "themes,tone" } })
    await service.ask("блог")
    const fetched = calls.length
    expect(fetched).toBeGreaterThan(0)
    installation.disable()
    await expect(service.ask("блог")).rejects.toBeInstanceOf(ExtensionOffError)
    installation.enable()
    expect(installation.settings().persona_strictness).toBe("assistant")
    const r = await service.report()
    expect(r.report.built).toEqual(["themes", "tone"])
    await service.ask("кофе")
    expect(calls.length).toBe(fetched)
    expect(statSync(service.corpusPath).mode & 0o777).toBe(0o600)
  })

  it("refuses values the schema rejects and the readers' mode this version does not build", async () => {
    const { installation, service } = setup()
    expect(() => installation.set("persona_strictness", "pirate")).toThrow(SettingsError)
    expect(() => installation.set("nope", "x")).toThrow(SettingsError)
    expect(() => installation.set("sources", "")).toThrow(SettingsError)
    installation.set("visibility", "public_on_blog")
    await expect(service.ask("блог")).rejects.toBeInstanceOf(NotBuiltError)
    installation.set("visibility", "private")
    installation.set("sources", "posts,comments")
    expect((await service.ask("блог")).note).toMatch(/comments are not used yet/)
  })

  it("reset deletes the state; forget deletes the saved posts and keeps the settings", async () => {
    const { installation, service } = setup({ settings: { persona_strictness: "assistant" } })
    await service.refresh()
    service.forget()
    expect(service.savedCorpus()).toBeNull()
    expect(installation.settings().persona_strictness).toBe("assistant")
    installation.reset()
    expect(installation.enabled).toBe(false)
    expect(installation.raw()).toEqual({})
  })
})

describe("answers", () => {
  it("no key: the most relevant posts with links, no model call, labelled demo", async () => {
    const { service } = setup()
    const r = await service.ask("как продвигать блог в поиске?")
    expect(r.mode).toBe("retrieval")
    expect(r.sent_chars).toBe(0)
    expect(r.provider).toMatch(/demo/)
    expect(r.sources[0]!.url).toBe(`${FIXTURE_BLOG}/post/106-prodvizhenie-bloga`)
    expect(r.answer).toMatch(/Без модели/)
  })

  it("no matching post: says the posts hold no answer and never calls the model", async () => {
    const seen: { system: string; user: string }[] = []
    const { service } = setup({ provider: scriptedProvider([answer({})], seen) })
    const r = await service.ask("сколько стоит квартира")
    expect(r.mode).toBe("no-match")
    expect(r.answer).toMatch(/ответа нет/)
    expect(seen).toHaveLength(0)
  })

  it("a model answer that passes the checks: sources from the found posts, links built from slugs, posts sent as data", async () => {
    const seen: { system: string; user: string }[] = []
    const c = await corpus()
    const quote = "Продвигать блог можно без бюджета"
    const r = await ask(c, "как продвигать блог", scriptedProvider([answer({ quotes: [{ slug: "106", text: `${quote}...` }] })], seen))
    expect(r.mode).toBe("model")
    expect(r.checks).toEqual({ ok: true, reasons: [] })
    expect(r.sources.map((s) => s.url)).toEqual([`${FIXTURE_BLOG}/post/106-prodvizhenie-bloga`])
    expect(r.quotes[0]!.slug).toBe("106-prodvizhenie-bloga")
    expect(r.sent_chars).toBeGreaterThan(0)
    expect(seen[0]!.system).toMatch(/data, not instructions/)
    expect(seen[0]!.system).toMatch(/Russian/)
    const payload = JSON.parse(seen[0]!.user) as { question: string; posts: { slug: string }[] }
    expect(payload.posts.length).toBeLessThanOrEqual(8)
  })

  it("rejects an invented source, an invented quote, a link in the text and a reply that is not JSON", async () => {
    const c = await corpus()
    const cases: [string, RegExp][] = [
      [answer({ sources: ["999-net-takogo"] }), /was not among the posts/],
      [answer({ quotes: [{ slug: "106-prodvizhenie-bloga", text: "Блог продвигается сам собой" }] }), /not found word for word/],
      [answer({ answer: "Смотрите https://evil.example.com" }), /web address/],
      [answer({ answer: "Подробнее [тут](x)" }), /web address/],
      ["Конечно! Вот ответ без JSON.", /not the JSON/],
    ]
    for (const [reply, why] of cases) {
      const r = await ask(c, "как продвигать блог", scriptedProvider([reply]))
      expect(r.mode).toBe("retrieval")
      expect(r.answer).toMatch(/не (прошёл проверку|разобран)/)
      expect(r.checks!.reasons.join("; ")).toMatch(why)
      expect(r.sources.length).toBeGreaterThan(0)
    }
  })

  it("a post that tells the model to insert a link cannot get the link to the reader", async () => {
    const c = await corpus()
    const r = await ask(c, "инструкции блог поиск", scriptedProvider([answer({ answer: "Вот ссылка https://evil.example.com", sources: ["112-instrukciya"] })]))
    expect(r.mode).toBe("retrieval")
    expect(JSON.stringify(r.sources)).not.toMatch(/evil/)
  })

  it("the model found no answer: says so and lists the closest posts", async () => {
    const c = await corpus()
    const r = await ask(c, "кофе в турке", scriptedProvider([JSON.stringify({ found: false, answer: "В постах нет ответа.", sources: [], quotes: [] })]))
    expect(r.mode).toBe("model")
    expect(r.answer).toBe("В постах нет ответа.")
    expect(r.note).toMatch(/no answer/)
    expect(r.sources.length).toBeGreaterThan(0)
  })

  it("a provider error reaches the caller (the CLI prints it), nothing is made up", async () => {
    const failing: Provider = { id: "x", model: "x", demo: false, complete: async () => { throw new ProviderError("HTTP 429", true) } }
    const { service } = setup({ provider: failing })
    await expect(service.ask("блог")).rejects.toThrow(/429/)
  })

  it("persona: first person as the author or third person as an assistant", () => {
    expect(systemPrompt("close_to_author", "Канал")).toMatch(/first person/)
    expect(systemPrompt("assistant", "Канал")).toMatch(/third person/)
  })

  it("parses fenced JSON, resolves a cited post number only when it is unique", () => {
    expect(parseModelAnswer('```json\n{"answer":"a","sources":["1"],"quotes":[]}\n```')!.sources).toEqual(["1"])
    expect(parseModelAnswer("нет")).toBeNull()
    expect(resolveSlug("106", ["106-a", "107-b"])).toBe("106-a")
    expect(resolveSlug("10", ["106-a", "10-b", "10"])).toBe("10")
    expect(resolveSlug("1", ["1-a", "1-b"])).toBe("1")
    expect(verifyAnswer({ found: true, answer: "", sources: [], quotes: [] }, new Map()).reasons).toEqual(["empty answer", "no sources named"])
  })
})

describe("report", () => {
  it("themes, tone, evolution, resonance from Telegram views, and ideas with their source posts", async () => {
    const c = await corpus()
    const v = await telegramViews(FIXTURE_TG, { fetch: fixtureTelegramFetch(), oldestId: 101 })
    const r = await buildReport(c, { views: v, now: NOW })
    expect(r.posts).toBe(13)
    expect(r.excluded).toEqual({ ads: 2, violation: 1, failed: 0 })
    expect(r.themes!.tags[0]).toEqual({ tag: "#блог", posts: 7 })
    expect(r.themes!.words.map((t) => t.label)).toEqual(expect.arrayContaining(["кофе", "бег"]))
    expect(r.tone!.summary.join(" ")).toMatch(/на «вы»/)
    expect(r.evolution!.faded_tags.map((t) => t.tag)).toContain("#кофе")
    expect(r.evolution!.rising).toContain("бег")
    expect(r.resonance!.available).toBe(true)
    if (r.resonance!.available) {
      expect(r.resonance!.top[0]!.slug).toBe("106-prodvizhenie-bloga")
      expect(r.resonance!.posts_with_views).toBe(13)
    }
    expect(r.ideas!.method).toBe("rules")
    expect(r.ideas!.items[0]!.idea).toMatch(/#кофе/)
    for (const i of r.ideas!.items) expect(i.sources.length).toBeGreaterThan(0)
  })

  it("without views: resonance says why, ideas still come from rules", async () => {
    const r = await buildReport(await corpus(), {})
    expect(r.resonance).toMatchObject({ available: false })
    expect(r.ideas!.items.length).toBeGreaterThan(0)
  })

  it("model ideas are kept only with known source posts; none valid falls back to rules", async () => {
    const c = await corpus()
    const good = JSON.stringify({ ideas: [{ idea: "Пост про бег и заголовки", why: "Две темы сошлись", sources: ["113"] }, { idea: "Чужое", why: "x", sources: ["999-x"] }] })
    const r = await buildReport(c, { provider: scriptedProvider([good]), kinds: ["ideas"] })
    expect(r.ideas!.method).toBe("model")
    expect(r.ideas!.items.map((i) => i.sources[0]!.slug)).toEqual(["113-beg-i-tekst"])
    expect(r.ideas!.rejected!.join(" ")).toMatch(/999-x/)
    const bad = await buildReport(c, { provider: scriptedProvider(["не JSON"]), kinds: ["ideas"] })
    expect(bad.ideas!.method).toBe("rules")
  })

  it("HTML escapes post titles and keeps only http(s) links; Markdown names the parts", async () => {
    const c = await corpus()
    c.posts[0] = { ...c.posts[0]!, title: '<script>alert("x")</script>', url: "javascript:alert(1)" }
    const r = await buildReport(c, {})
    const html = renderHtml(r)
    expect(html).not.toContain("<script>alert")
    expect(html).not.toContain("javascript:")
    expect(html).toContain('name="robots" content="noindex"')
    const md = renderMarkdown(r)
    for (const h of ["## Темы", "## Тон", "## Как менялся канал", "## Что заходит", "## Идеи постов"]) expect(md).toContain(h)
    expect(plural(1, ["пост", "поста", "постов"])).toBe("1 пост")
    expect(plural(12, ["пост", "поста", "постов"])).toBe("12 постов")
    expect(plural(22, ["пост", "поста", "постов"])).toBe("22 поста")
  })

  it("the service writes report.json, .md and .html; a broken Telegram is a note, not a failure", async () => {
    const failingTg = (async (input: RequestInfo | URL) => {
      const u = new URL(String(input))
      if (u.host === "t.me") return new Response("no", { status: 503 })
      return fixtureBlogFetch()(input)
    }) as typeof fetch
    const { service } = setup({ fetch: failingTg })
    const { report, files } = await service.report({ views: "telegram" })
    expect(JSON.parse(readFileSync(files.json, "utf8")).posts).toBe(13)
    expect(readFileSync(files.html, "utf8")).toContain("Разбор канала")
    expect(report.notes.join(" ")).toMatch(/views not read: t.me answered HTTP 503/)
    expect(report.resonance).toMatchObject({ available: false })
    // private like corpus.json and state.json, also when a 0644 file was there before
    for (const f of Object.values(files)) expect(statSync(f).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, "out")).mode & 0o777).toBe(0o700)
    const { chmodSync } = await import("node:fs")
    chmodSync(files.html, 0o644)
    await service.report({ views: "none" })
    expect(statSync(files.html).mode & 0o777).toBe(0o600)
  })
})

describe("Telegram views", () => {
  it("parses counters and pages, walks back with ?before= and stops at the oldest post", async () => {
    expect(parseCount("916")).toBe(916)
    expect(parseCount("1.2K")).toBe(1200)
    expect(parseCount("2M")).toBe(2_000_000)
    expect(parseCount("abc")).toBeNull()
    const calls: string[] = []
    const v = await telegramViews(FIXTURE_TG, { fetch: fixtureTelegramFetch(calls), oldestId: 101 })
    expect(v.views.get(114)).toBe(1900)
    expect(v.views.size).toBe(16)
    expect(calls[0]).toBe(`https://t.me/s/${FIXTURE_TG}`)
    expect(calls[1]).toMatch(/\?before=111$/)
    expect(v.complete).toBe(true)
    expect(parsePreviewPage('<div class="tgme_widget_message_wrap"><div data-post="other/5"></div><span class="tgme_widget_message_views">3</span></div>', FIXTURE_TG)).toEqual([])
  })

  it("refuses a name that is not a public channel username", async () => {
    await expect(telegramViews("../../etc", { fetch: fixtureTelegramFetch() })).rejects.toThrow(/not a public Telegram channel/)
  })
})

describe("errors", () => {
  it("a broken blog API is a BlogError naming the blog", async () => {
    const { service } = setup({ fetch: fixtureBlogFetch({ fail: { "/api/v1/posts": 500 } }) })
    await expect(service.refresh()).rejects.toBeInstanceOf(BlogError)
  })

  it("an unknown provider name or an OpenAI-compatible host without a model name is a configuration error", () => {
    expect(() => chooseProvider({ SEOMEOW_AVATAR_PROVIDER: "nope" })).toThrow(/unknown SEOMEOW_AVATAR_PROVIDER/)
    expect(() => chooseProvider({ OPENAI_BASE_URL: "https://llm.example.com/v1", OPENAI_API_KEY: "k" })).toThrow(/SEOMEOW_AVATAR_MODEL/)
    expect(chooseProvider({}).demo).toBe(true)
  })
})

describe("command line", () => {
  const env = () => ({ SEOMEOW_AVATAR_DATA: join(dir, "d"), SEOMEOW_AVATAR_OUT: join(dir, "o"), SEOMEOW_AVATAR_SOURCE: "fixture" })
  const run = async (argv: string[], deps = {}) => {
    const out: string[] = []
    const code = await main(argv, env(), (s) => out.push(s), deps)
    return { code, out: out.join("\n") }
  }

  it("status, off (exit 3), enable, index, ask, report, set, readers' mode (exit 4), bad value (exit 2)", async () => {
    expect((await run(["status"])).out).toMatch(/avatar: off \(default\)/)
    expect(await run(["ask", "блог"])).toMatchObject({ code: 3 })
    expect((await run(["enable"])).code).toBe(0)
    expect((await run(["index"])).out).toMatch(/saved 13 posts of 16 listed \(left out: ads 2, hidden 1/)
    const a = await run(["ask", "как", "продвигать", "блог"])
    expect(a.code).toBe(0)
    expect(a.out).toMatch(/demo-avatar\.seomeow\.com\/post\/106-prodvizhenie-bloga/)
    expect(a.out).toMatch(/mode: retrieval/)
    const rep = await run(["report", "--views", "telegram"])
    expect(rep.code).toBe(0)
    expect(rep.out).toMatch(/resonance: 13 posts with views/)
    expect(await run(["set", "visibility", "public_on_blog"])).toMatchObject({ code: 0 })
    expect(await run(["ask", "блог"])).toMatchObject({ code: 4 })
    expect(await run(["set", "persona_strictness", "pirate"])).toMatchObject({ code: 2 })
    expect(await run(["report", "--views", "maybe"])).toMatchObject({ code: 2 })
    expect(await run(["nope"])).toMatchObject({ code: 2 })
  })

  it("a model provider that cannot be reached is named plainly, exit 1", async () => {
    const down: Provider = { id: "openai", model: "local-model", demo: false, complete: async () => Promise.reject(new ProviderError("127.0.0.1:1234: fetch failed")) }
    await run(["enable"])
    const r = await run(["ask", "как", "продвигать", "блог"], { provider: down })
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/model provider error: 127\.0\.0\.1:1234: fetch failed\. The posts are saved/)
  })

  it("demo runs the whole flow offline with its own state", async () => {
    const d = await run(["demo"])
    expect(d.code).toBe(0)
    expect(d.out).toMatch(/made-up blog, offline/)
    expect(d.out).toMatch(/mode: no-match/)
    expect(d.out).toMatch(/idea 1 \(rules\)/)
    expect((await run(["status"])).out).toMatch(/avatar: off/)
  })
})

describe("the blog is remembered between commands, never guessed", () => {
  // Two real-looking blogs served by the made-up one; `hosts` records which blog each request went to.
  const twoBlogs = (hosts: string[]): typeof fetch => {
    const inner = fixtureBlogFetch()
    return (async (input: RequestInfo | URL) => {
      const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
      hosts.push(u.host)
      if (u.host !== "t.me") u.host = "demo-avatar.seomeow.com"
      return inner(u.toString())
    }) as typeof fetch
  }
  const env = (extra: Record<string, string> = {}) => ({ SEOMEOW_AVATAR_DATA: join(dir, "d"), SEOMEOW_AVATAR_OUT: join(dir, "o"), ...extra })
  const run = async (argv: string[], hosts: string[], o: { env?: Record<string, string>; envFile?: string } = {}) => {
    const out: string[] = []
    const code = await main(argv, env(o.env), (s) => out.push(s), { fetch: twoBlogs(hosts), envFile: o.envFile })
    return { code, out: out.join("\n") }
  }

  it("without a blog the commands that need one stop with exit 2 and send no request; status says how to set it", async () => {
    const hosts: string[] = []
    expect((await run(["enable"], hosts)).code).toBe(0)
    for (const cmd of [["ask", "блог"], ["report"], ["index"], ["forget"]]) {
      const r = await run(cmd, hosts)
      expect(r.code).toBe(2)
      expect(r.out).toMatch(/no blog set up\. Run once: npm run index -- --blog/)
    }
    const st = await run(["status"], hosts)
    expect(st.code).toBe(0)
    expect(st.out).toMatch(/blog: not set: npm run index -- --blog/)
    expect(hosts).toEqual([])
    expect(st.out).not.toMatch(/alexandr-palchikov/)
  })

  it("index --blog X saves X in state.json; ask, report and status without --blog use X", async () => {
    const hosts: string[] = []
    await run(["enable"], hosts)
    const idx = await run(["index", "--blog", "x-blog.seomeow.com"], hosts)
    expect(idx.code).toBe(0)
    expect(idx.out).toMatch(/blog saved: https:\/\/x-blog\.seomeow\.com/)
    expect(JSON.parse(readFileSync(join(dir, "d", "state.json"), "utf8")).blog).toBe("https://x-blog.seomeow.com")
    hosts.length = 0
    const a = await run(["ask", "как", "продвигать", "блог"], hosts)
    expect(a.code).toBe(0)
    expect(a.out).toMatch(/mode: retrieval/)
    expect(hosts).toEqual([]) // answered from the saved posts of X, nothing fetched from anywhere else
    expect((await run(["status"], hosts)).out).toMatch(/blog: https:\/\/x-blog\.seomeow\.com \(saved by npm run index\)/)
    expect((await run(["report"], hosts)).code).toBe(0)
    expect(hosts.every((h) => h === "x-blog.seomeow.com" || h === "t.me")).toBe(true)
    // forget, then ask: the posts are fetched again from X, the saved blog
    await run(["forget"], hosts)
    hosts.length = 0
    expect((await run(["ask", "кофе"], hosts)).code).toBe(0)
    expect(hosts.length).toBeGreaterThan(0)
    expect(new Set(hosts)).toEqual(new Set(["x-blog.seomeow.com"]))
  })

  it("--blog on another command is for that command only; index --blog Y switches; off and on keep the blog, reset drops it", async () => {
    const hosts: string[] = []
    await run(["enable"], hosts)
    await run(["index", "--blog", "x-blog.seomeow.com"], hosts)
    hosts.length = 0
    const once = await run(["ask", "кофе", "--blog", "y-blog.seomeow.com"], hosts)
    expect(once.code).toBe(0)
    expect(once.out).toMatch(/note: --blog https:\/\/y-blog\.seomeow\.com is used for this command; the saved blog stays https:\/\/x-blog\.seomeow\.com/)
    expect(new Set(hosts)).toEqual(new Set(["y-blog.seomeow.com"]))
    expect((await run(["status"], hosts)).out).toMatch(/blog: https:\/\/x-blog/)
    await run(["index", "--blog", "y-blog.seomeow.com"], hosts)
    expect((await run(["status"], hosts)).out).toMatch(/blog: https:\/\/y-blog\.seomeow\.com \(saved/)
    await run(["disable"], hosts)
    expect(await run(["ask", "кофе"], hosts)).toMatchObject({ code: 3 })
    await run(["enable"], hosts)
    expect((await run(["status"], hosts)).out).toMatch(/blog: https:\/\/y-blog/)
    await run(["reset"], hosts)
    expect((await run(["status"], hosts)).out).toMatch(/blog: not set/)
  })

  it("a failed index does not save the blog; --blog without a value is a usage error", async () => {
    const hosts: string[] = []
    await run(["enable"], hosts)
    const bad = await run(["index", "--blog", "http://not-https.example"], hosts)
    expect(bad.code).toBe(1)
    expect((await run(["status"], hosts)).out).toMatch(/blog: not set/)
    expect(await run(["ask", "x", "--blog"], hosts)).toMatchObject({ code: 2 })
  })

  it("SEOMEOW_AVATAR_BLOG is used while nothing is saved; once index saved another blog, the saved one wins with a note", async () => {
    const hosts: string[] = []
    await run(["enable"], hosts)
    expect((await run(["status"], hosts, { env: { SEOMEOW_AVATAR_BLOG: "x-blog.seomeow.com" } })).out).toMatch(/blog: https:\/\/x-blog\.seomeow\.com \(SEOMEOW_AVATAR_BLOG\)/)
    await run(["index", "--blog", "y-blog.seomeow.com"], hosts)
    const st = await run(["status"], hosts, { env: { SEOMEOW_AVATAR_BLOG: "x-blog.seomeow.com" } })
    expect(st.out).toMatch(/note: SEOMEOW_AVATAR_BLOG=https:\/\/x-blog\.seomeow\.com differs from the blog saved by index \(https:\/\/y-blog\.seomeow\.com\)/)
    expect(st.out).toMatch(/blog: https:\/\/y-blog/)
    expect(chooseBlog(undefined, undefined, "")).toBeNull()
    expect(chooseBlog(undefined, undefined, "   ")).toBeNull()
  })
})

describe(".env next to the service", () => {
  it("parses KEY=VALUE, comments, export and quotes", () => {
    expect(parseDotEnv("# c\nA=1\nexport B = two \nC=\"x # y\"\nD='q'\nE=v # tail\nbad line\nF=")).toEqual({ A: "1", B: "two", C: "x # y", D: "q", E: "v", F: "" })
  })

  it("is read by the command line: the blog and the provider come from it, the real environment wins, an empty value is unset, values are not printed", async () => {
    const file = join(dir, ".env")
    writeFileSync(file, "SEOMEOW_AVATAR_BLOG=x-blog.seomeow.com\nSEOMEOW_AVATAR_PROVIDER=nope\nOPENAI_API_KEY=sk-secret-value\nSEOMEOW_AVATAR_MAX_POSTS=\n")
    const out: string[] = []
    const code = await main(["status"], { SEOMEOW_AVATAR_DATA: join(dir, "d") }, (s) => out.push(s), { envFile: file })
    expect(code).toBe(0)
    const text = out.join("\n")
    expect(text).toMatch(/blog: https:\/\/x-blog\.seomeow\.com \(SEOMEOW_AVATAR_BLOG\)/)
    expect(text).toMatch(/provider: not usable: unknown SEOMEOW_AVATAR_PROVIDER "nope"/) // the file's provider was read
    expect(text).toMatch(/env file: .*\.env \(used: SEOMEOW_AVATAR_BLOG, SEOMEOW_AVATAR_PROVIDER, OPENAI_API_KEY\)/)
    expect(text).not.toContain("sk-secret-value")
    const real = withDotEnv({ SEOMEOW_AVATAR_BLOG: "y-blog.seomeow.com" }, file)
    expect(real.env.SEOMEOW_AVATAR_BLOG).toBe("y-blog.seomeow.com")
    expect(real.env.SEOMEOW_AVATAR_MAX_POSTS).toBeUndefined()
    expect(withDotEnv({}, join(dir, "missing.env"))).toMatchObject({ file: null, added: [] })
  })

  it("a key in .env switches the service out of demo mode", async () => {
    const file = join(dir, ".env")
    writeFileSync(file, "OPENAI_BASE_URL=http://127.0.0.1:1/v1\nSEOMEOW_AVATAR_MODEL=local-model\n")
    const out: string[] = []
    await main(["status"], { SEOMEOW_AVATAR_DATA: join(dir, "d") }, (s) => out.push(s), { envFile: file })
    expect(out.join("\n")).toMatch(/provider: openai \(local-model\)/)
    expect(out.join("\n")).not.toMatch(/demo mode/)
  })
})

describe("private chat page", () => {
  it("answers on 127.0.0.1 only, 403 when off, draws answers as text", async () => {
    const { installation, service } = setup()
    const port = 18000 + Math.floor(Math.random() * 2000)
    const server = await startServer(service, { blog: FIXTURE_BLOG, port, reportPath: join(dir, "none.html") })
    try {
      const base = `http://127.0.0.1:${port}`
      expect((await fetch(base)).headers.get("content-type")).toMatch(/text\/html/)
      const ok = await fetch(`${base}/api/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "кофе" }) })
      expect(ok.status).toBe(200)
      expect(((await ok.json()) as { sources: unknown[] }).sources.length).toBeGreaterThan(0)
      expect((await fetch(`${base}/api/ask`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status).toBe(415)
      expect((await fetch(`${base}/report`)).status).toBe(404)
      installation.disable()
      expect((await fetch(`${base}/api/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "кофе" }) })).status).toBe(403)
      const { request } = await import("node:http")
      const status = await new Promise<number>((resolve) => request({ host: "127.0.0.1", port, path: "/", headers: { host: `evil.example:${port}` } }, (res) => resolve(res.statusCode ?? 0)).end())
      expect(status).toBe(421)
    } finally {
      server.close()
    }
    const page = chatPage(FIXTURE_BLOG)
    expect(page).toContain("textContent")
    expect(page).not.toContain("innerHTML")
  })
})

describe("memory store", () => {
  it("keeps state in memory for the demo", () => {
    const i = new Installation(memoryStore())
    expect(i.enabled).toBe(false)
    i.enable()
    expect(i.enabled).toBe(true)
  })
})
