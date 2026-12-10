import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { validateSettings } from "@seomeow/registry"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { main } from "../src/cli.js"
import { FIXTURE_BLOG, fixtureBlogFetch, fixturePost } from "../src/fixtures.js"
import { detectLanguage } from "../src/langs.js"
import { parseReply, ReplyError, systemPrompt } from "../src/prompt.js"
import { anthropicProvider, chooseProvider, ConfigError, mockProvider, openaiProvider, type Provider, ProviderError, type TranslateRequest } from "../src/providers.js"
import { maskGlossary, segmentContent, unmaskGlossary } from "../src/segments.js"
import { startServer } from "../src/server.js"
import { ExtensionOffError, Translator } from "../src/service.js"
import { alternates } from "../src/site.js"
import { defaults, fileStore, Installation, manifest, memoryStore, SettingsError } from "../src/state.js"
import { batches, TranslationStore } from "../src/translate.js"

let dir: string
let servers: Server[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "translate-"))
})
afterEach(() => {
  for (const s of servers) s.close()
  servers = []
  rmSync(dir, { recursive: true, force: true })
})

/** A "real" provider for tests: uppercases text, keeps tokens, records every call. */
function recordingProvider(calls: TranslateRequest[] = [], demo = false): Provider {
  return {
    id: "test",
    model: "upper",
    demo,
    async translate(req) {
      calls.push(req)
      return req.texts.map((t) => `${req.target.toUpperCase()}: ${t.replace(/[\p{Script=Cyrillic}]+/gu, (w) => w.toUpperCase())}`)
    },
  }
}

function setup(opts: { provider?: Provider; calls?: string[]; overrides?: Record<string, unknown>; fail?: Record<string, number>; enable?: boolean; maxChars?: number } = {}) {
  const installation = new Installation(fileStore(join(dir, "state.json")))
  if (opts.enable !== false) {
    installation.enable()
    installation.set("languages", "en,de")
    installation.set("glossary", "SeoMeow,Telegram")
  }
  const store = new TranslationStore(join(dir, "translations"))
  const siteDir = join(dir, "site")
  const svc = new Translator({
    blog: FIXTURE_BLOG,
    installation,
    store,
    siteDir,
    provider: opts.provider ?? recordingProvider(),
    fetch: fixtureBlogFetch({ calls: opts.calls, overrides: opts.overrides, fail: opts.fail }),
    maxChars: opts.maxChars,
  })
  return { installation, store, siteDir, svc }
}

const page = (siteDir: string, lang: string, slug: string) => readFileSync(join(siteDir, lang, "post", slug, "index.html"), "utf8")

describe("manifest and settings", () => {
  it("the service uses the manifest's settings; beta, paid, team contributor, neutral text", () => {
    const m = manifest()
    expect(m.status).toBe("beta")
    expect(m.pricing).toBe("paid")
    expect(m.contributors).toEqual(["AleksandrPalchikov"])
    expect(m.description.ru).not.toMatch(/(^|[^\p{L}])(ты|вы|твой|ваш|твоём|вашем)([^\p{L}]|$)/iu)
    expect(m.description.ru).not.toContain("кода пока нет")
    expect(defaults()).toMatchObject({ source_language: "auto", mode: "adapt", auto_translate_new: true, translate_history: false })
    expect(validateSettings(m.settings, { languages: ["en"], glossary: ["SeoMeow"] }).valid).toBe(true)
  })

  it("bad values are refused with the schema's errors; unknown keys too", () => {
    const inst = new Installation(memoryStore())
    expect(() => inst.set("languages", "xx")).toThrow(SettingsError)
    expect(() => inst.set("source_language", "Russian")).toThrow(SettingsError)
    expect(() => inst.set("mode", "creative")).toThrow(SettingsError)
    expect(() => inst.set("translate_history", "yes")).toThrow(/true or false/)
    expect(() => inst.set("nonsense", "1")).toThrow(/unknown setting/)
    expect(() => inst.settings()).toThrow(/no languages yet/)
    inst.set("languages", "en, de")
    expect(inst.settings().languages).toEqual(["en", "de"])
  })
})

describe("off by default, off and on again", () => {
  it("off: no request to the blog, no model call, CLI exits 3", async () => {
    const calls: string[] = []
    const modelCalls: TranslateRequest[] = []
    const { svc } = setup({ enable: false, calls, provider: recordingProvider(modelCalls) })
    await expect(svc.translate({ limit: 3 })).rejects.toBeInstanceOf(ExtensionOffError)
    await expect(svc.estimate(3)).rejects.toBeInstanceOf(ExtensionOffError)
    expect(calls).toEqual([])
    expect(modelCalls).toEqual([])
    const out: string[] = []
    const code = await main(["translate", "--source", "fixture"], { SEOMEOW_TRANSLATE_DATA: join(dir, "d"), SEOMEOW_TRANSLATE_OUT: join(dir, "o") }, (s) => out.push(s))
    expect(code).toBe(3)
    expect(out.join("\n")).toContain("Nothing was fetched or translated")
  })

  it("off removes the pages (no trace) and keeps settings and translations; on again rebuilds them with no model call", async () => {
    const calls: TranslateRequest[] = []
    const { installation, siteDir, svc } = setup({ provider: recordingProvider(calls) })
    await svc.translate({ limit: 3 })
    const first = calls.length
    expect(first).toBeGreaterThan(0)
    expect(existsSync(join(siteDir, "en", "post", "30-kak-my-zapustili-blog", "index.html"))).toBe(true)
    expect(statSync(join(dir, "state.json")).mode & 0o777).toBe(0o600)

    installation.disable()
    expect(await svc.build()).toEqual([])
    expect(existsSync(siteDir)).toBe(false)
    expect(installation.raw()).toMatchObject({ languages: ["en", "de"], glossary: ["SeoMeow", "Telegram"] })

    installation.enable()
    const files = await svc.build()
    expect(files).toContain(join("de", "post", "31-pochemu-perevod-a-ne-pereskaz", "index.html"))
    const again = await svc.translate({ limit: 3 })
    expect(calls.length).toBe(first)
    expect(again.translated).toEqual([])
    expect(again.kept).toHaveLength(4)
  })

  it("CLI: enable, set, disable keeps settings; reset deletes them", async () => {
    const env = { SEOMEOW_TRANSLATE_DATA: join(dir, "d"), SEOMEOW_TRANSLATE_OUT: join(dir, "o"), SEOMEOW_TRANSLATE_PROVIDER: "mock" }
    const out: string[] = []
    const run = (...a: string[]) => main([...a, "--source", "fixture"], env, (s) => out.push(s))
    expect(await run("enable")).toBe(0)
    expect(await run("set", "languages", "en")).toBe(0)
    expect(await run("set", "languages", "zz")).toBe(2)
    expect(await run("translate", "--limit", "3")).toBe(0)
    expect(existsSync(join(dir, "o", "site", "en", "post", "30-kak-my-zapustili-blog", "index.html"))).toBe(true)
    expect(await run("disable")).toBe(0)
    expect(existsSync(join(dir, "o", "site"))).toBe(false)
    out.length = 0
    expect(await run("status")).toBe(0)
    expect(out.join("\n")).toContain('"languages":["en"]')
    expect(out.join("\n")).toContain("stored translations en: 2")
    expect(await run("reset")).toBe(0)
    out.length = 0
    await run("status")
    expect(out.join("\n")).toContain("settings: {}")
  })
})

describe("translation", () => {
  it("only text leaves go to the model: code, links, mentions, hashtags and images stay; glossary terms come back as written", async () => {
    const calls: TranslateRequest[] = []
    const { store, svc } = setup({ provider: recordingProvider(calls) })
    const report = await svc.translate({ limit: 3 })
    expect(report.source_language).toBe("ru")
    expect(report.source_language_guessed).toBe(true)
    expect(report.languages).toEqual(["en", "de"])
    const sent = calls.flatMap((c) => c.texts).join("\n")
    expect(sent).not.toContain("npm run demo")
    expect(sent).not.toContain("@demo_channel")
    expect(sent).not.toContain("#запуск")
    expect(sent).not.toContain("SeoMeow")
    expect(sent).toContain("[[T0]]")
    expect(calls.every((c) => c.mode === "adapt" && c.source === "ru")).toBe(true)
    const t = store.get("en", "30-kak-my-zapustili-blog")!
    expect(t.title).toBe("EN: КАК МЫ ЗАПУСТИЛИ БЛОГ НА SeoMeow")
    const json = JSON.stringify(t.content)
    expect(json).toContain("npm run demo -- --posts 3")
    expect(json).toContain("https://example.org/launch?a=1&b=2")
    expect(json).toContain('"text":"@demo_channel"')
    expect(json).toContain("/cdn/m/30/p.jpg")
    expect(t.warnings).toEqual([])
  })

  it("thin posts are skipped; the channel's own language is not a target", async () => {
    const { installation, svc } = setup()
    installation.set("languages", "en,ru")
    installation.set("source_language", "ru")
    const r = await svc.translate({ limit: 3 })
    expect(r.languages).toEqual(["en"])
    expect(r.skipped.map((s) => s.slug)).toContain("32-korotko")
    expect(r.skipped.find((s) => s.slug === "*")!.reason).toContain("not translated into itself")
  })

  it("an edited post is translated again; an unchanged one is not", async () => {
    const calls: TranslateRequest[] = []
    const a = setup({ provider: recordingProvider(calls) })
    await a.svc.translate({ slugs: ["31-pochemu-perevod-a-ne-pereskaz"] })
    const n = calls.length
    const edited = fixturePost("31")
    edited.title = "Почему перевод, а не пересказ (обновлено)"
    const b = new Translator({ blog: FIXTURE_BLOG, installation: a.installation, store: a.store, siteDir: a.siteDir, provider: recordingProvider(calls), fetch: fixtureBlogFetch({ overrides: { "31": edited } }) })
    const r = await b.translate({ slugs: ["31-pochemu-perevod-a-ne-pereskaz"] })
    expect(r.translated.map((x) => x.lang)).toEqual(["en", "de"])
    expect(calls.length).toBeGreaterThan(n)
    expect(a.store.get("de", "31-pochemu-perevod-a-ne-pereskaz")!.title).toContain("(ОБНОВЛЕНО)")
  })

  it("a demo translation never replaces a real one; a real one replaces a demo one", async () => {
    const { installation, store, siteDir } = setup({ provider: mockProvider() })
    const mk = (p: Provider) => new Translator({ blog: FIXTURE_BLOG, installation, store, siteDir, provider: p, fetch: fixtureBlogFetch() })
    await mk(mockProvider()).translate({ slugs: ["30-kak-my-zapustili-blog"] })
    expect(store.get("en", "30-kak-my-zapustili-blog")!.demo).toBe(true)
    await mk(recordingProvider()).translate({ slugs: ["30-kak-my-zapustili-blog"] })
    expect(store.get("en", "30-kak-my-zapustili-blog")!.demo).toBe(false)
    const r = await mk(mockProvider()).translate({ slugs: ["30-kak-my-zapustili-blog"] })
    expect(r.kept).toHaveLength(2)
    expect(store.get("en", "30-kak-my-zapustili-blog")!.demo).toBe(false)
  })

  it("the budget stops sending; a failing model call fails one language of one post, not the run", async () => {
    const small = setup({ maxChars: 700 })
    const r = await small.svc.translate({ limit: 3 })
    expect(r.budget_reached).toBe(true)
    expect(r.chars_sent).toBeLessThanOrEqual(700)
    expect(r.skipped.some((s) => s.reason.startsWith("budget"))).toBe(true)

    const flaky: Provider = {
      id: "flaky",
      model: "x",
      demo: false,
      async translate(req) {
        if (req.target === "de") throw new ProviderError("HTTP 500")
        return req.texts
      },
    }
    const f = setup({ provider: flaky })
    const r2 = await f.svc.translate({ limit: 3 })
    expect(r2.translated.every((t) => t.lang === "en")).toBe(true)
    expect(r2.failed.map((x) => x.lang)).toEqual(["de", "de"])
  })

  it("a model that merges fragments: the batch is split until the counts match", async () => {
    const seen: number[] = []
    const merging: Provider = {
      id: "merging",
      model: "x",
      demo: false,
      async translate(req) {
        seen.push(req.texts.length)
        if (req.texts.length > 3) throw new ProviderError("the model's reply could not be used: expected 9, got 8", false, true)
        return req.texts.map((t) => `ok ${t}`)
      },
    }
    const { store, svc } = setup({ provider: merging })
    const r = await svc.translate({ slugs: ["30-kak-my-zapustili-blog"] })
    expect(r.failed).toEqual([])
    expect(store.get("en", "30-kak-my-zapustili-blog")!.title).toBe("ok Как мы запустили блог на [[T0]]".replace("[[T0]]", "SeoMeow"))
    expect(seen[0]).toBeGreaterThan(3)
    expect(seen.filter((n) => n <= 3).length).toBeGreaterThan(2)
  })

  it("blog errors: a missing post is reported, the others go on; unsafe slugs are refused before any request", async () => {
    const calls: string[] = []
    const { svc } = setup({ calls, fail: { "/api/v1/posts/31-pochemu-perevod-a-ne-pereskaz": 500 } })
    const r = await svc.translate({ slugs: ["30-kak-my-zapustili-blog", "31-pochemu-perevod-a-ne-pereskaz", "../etc", "99-missing"] })
    expect(r.translated.map((t) => t.slug)).toEqual(["30-kak-my-zapustili-blog", "30-kak-my-zapustili-blog"])
    expect(r.failed.map((x) => x.slug).sort()).toEqual(["31-pochemu-perevod-a-ne-pereskaz", "99-missing"])
    expect(r.skipped).toContainEqual({ slug: "../etc", reason: "unsafe slug refused" })
    expect(calls.some((c) => c.includes("etc"))).toBe(false)
  })

  it("settings semantics: new posts only after enabling; the archive only with --confirm", async () => {
    const { installation, svc } = setup()
    // Turned on 2026-11-24: post 31 (11-25) is new, post 30 (11-20) is archive.
    const store = memoryStore({ enabled: true, enabled_at: "2026-11-24T00:00:00Z", settings: { languages: ["en"] } })
    const inst = new Installation(store)
    const s2 = new Translator({ blog: FIXTURE_BLOG, installation: inst, store: new TranslationStore(join(dir, "t2")), siteDir: join(dir, "s2"), provider: recordingProvider(), fetch: fixtureBlogFetch() })
    const res = await s2.sync()
    expect(res.new_posts!.translated.map((t) => t.slug)).toEqual(["31-pochemu-perevod-a-ne-pereskaz"])
    expect(res.new_posts!.skipped.find((s) => s.slug === "30-kak-my-zapustili-blog")!.reason).toContain("before the extension was turned on")

    installation.set("translate_history", "true")
    await expect(svc.sync()).rejects.toThrow(/only after a confirmation/)
    const done = await svc.sync({ confirm: true })
    expect(done.archive!.translated).toHaveLength(4)
    const out: string[] = []
    const env = { SEOMEOW_TRANSLATE_DATA: join(dir, "d"), SEOMEOW_TRANSLATE_OUT: join(dir, "o"), SEOMEOW_TRANSLATE_PROVIDER: "mock" }
    await main(["enable", "--source", "fixture"], env, () => {})
    await main(["set", "languages", "en", "--source", "fixture"], env, () => {})
    await main(["set", "translate_history", "true", "--source", "fixture"], env, () => {})
    expect(await main(["sync", "--source", "fixture"], env, (s) => out.push(s))).toBe(4)
    expect(out.join("\n")).toContain('"chars_total"')
  })

  it("estimate counts characters and calls no model", async () => {
    const calls: TranslateRequest[] = []
    const { svc } = setup({ provider: recordingProvider(calls) })
    const e = await svc.estimate(3)
    expect(e).toMatchObject({ posts: 3, languages: ["en", "de"], source_language: "ru", thin_skipped: 1, already_translated: 0 })
    expect(e.chars_total).toBe(e.chars_per_language * 2)
    expect(calls).toEqual([])
  })
})

describe("pages", () => {
  it("each version: lang, canonical to itself, hreflang to every version incl. itself and x-default, notice, JSON-LD", async () => {
    const { siteDir, svc } = setup()
    await svc.translate({ limit: 3 })
    const html = page(siteDir, "de", "30-kak-my-zapustili-blog")
    expect(html).toContain('<html lang="de" dir="ltr">')
    expect(html).toContain('<link rel="canonical" href="https://demo-blog.seomeow.com/de/post/30-kak-my-zapustili-blog">')
    for (const [l, href] of [
      ["ru", "https://demo-blog.seomeow.com/post/30-kak-my-zapustili-blog"],
      ["en", "https://demo-blog.seomeow.com/en/post/30-kak-my-zapustili-blog"],
      ["de", "https://demo-blog.seomeow.com/de/post/30-kak-my-zapustili-blog"],
      ["x-default", "https://demo-blog.seomeow.com/post/30-kak-my-zapustili-blog"],
    ]) expect(html).toContain(`<link rel="alternate" hreflang="${l}" href="${href}">`)
    expect(html).toContain("Automatisch übersetzt. Original:")
    expect(html).toContain('<meta property="og:locale" content="de_DE">')
    expect(html).not.toContain("noindex")
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!)
    expect(ld).toMatchObject({ "@type": "BlogPosting", inLanguage: "de", translationOfWork: { url: "https://demo-blog.seomeow.com/post/30-kak-my-zapustili-blog", inLanguage: "ru" } })
    expect(html).toContain("<pre><code>npm run demo -- --posts 3</code></pre>")
    expect(html).toContain('href="https://example.org/launch?a=1&amp;b=2"')
  })

  it("sitemap per language with alternates, a sitemap index, llms.txt per language, head snippet for the original", async () => {
    const { siteDir, svc } = setup()
    await svc.translate({ limit: 3 })
    const sm = readFileSync(join(siteDir, "en", "sitemap.xml"), "utf8")
    expect(sm).toContain("<loc>https://demo-blog.seomeow.com/en/post/31-pochemu-perevod-a-ne-pereskaz</loc>")
    expect(sm).toContain('<xhtml:link rel="alternate" hreflang="x-default" href="https://demo-blog.seomeow.com/post/31-pochemu-perevod-a-ne-pereskaz"/>')
    expect(sm).not.toContain("32-korotko")
    expect(readFileSync(join(siteDir, "sitemap-languages.xml"), "utf8")).toContain("<loc>https://demo-blog.seomeow.com/de/sitemap.xml</loc>")
    expect(readFileSync(join(siteDir, "de", "llms.txt"), "utf8")).toContain("(https://demo-blog.seomeow.com/de/post/30-kak-my-zapustili-blog)")
    const head = readFileSync(join(siteDir, "head-snippets", "30-kak-my-zapustili-blog.html"), "utf8")
    expect(head).toContain('hreflang="en" href="https://demo-blog.seomeow.com/en/post/30-kak-my-zapustili-blog"')
  })

  it("demo mode: a banner and noindex on every page, and demo pages stay out of sitemaps and llms.txt", async () => {
    const { siteDir, svc } = setup({ provider: mockProvider() })
    await svc.translate({ limit: 3 })
    const html = page(siteDir, "en", "30-kak-my-zapustili-blog")
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain("Demo mode (mock provider)")
    expect(html).toContain("[en demo]")
    expect(readFileSync(join(siteDir, "en", "sitemap.xml"), "utf8")).not.toContain("<url>")
    expect(readFileSync(join(siteDir, "en", "llms.txt"), "utf8")).not.toContain("/en/post/")
  })

  it("a language removed from the settings disappears from pages and hreflang", async () => {
    const { installation, siteDir, svc } = setup()
    await svc.translate({ limit: 3 })
    installation.set("languages", "en")
    await svc.build()
    expect(existsSync(join(siteDir, "de"))).toBe(false)
    expect(page(siteDir, "en", "30-kak-my-zapustili-blog")).not.toContain('hreflang="de"')
  })

  it("alternates list the original, the translations that exist and x-default", () => {
    const ctx = { channelName: "c", blogBase: "https://b.seomeow.com", publicBase: "https://example.com/blog/", sourceLang: "ru", byLang: { en: [{ slug: "1-a" }], de: [] } } as never
    expect(alternates(ctx, "1-a")).toEqual([
      { hreflang: "ru", href: "https://b.seomeow.com/post/1-a" },
      { hreflang: "en", href: "https://example.com/blog/en/post/1-a" },
      { hreflang: "x-default", href: "https://b.seomeow.com/post/1-a" },
    ])
  })

  it("the local server serves pages and refuses paths outside the site", async () => {
    const { siteDir, svc } = setup()
    await svc.translate({ limit: 3 })
    const server = await startServer(siteDir, 0)
    servers.push(server)
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const ok = await fetch(`${base}/en/post/30-kak-my-zapustili-blog`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get("content-type")).toContain("text/html")
    expect((await fetch(`${base}/en/sitemap.xml`)).headers.get("content-type")).toContain("xml")
    expect((await fetch(`${base}/%2e%2e/%2e%2e/etc/passwd`)).status).toBe(404)
  })
})

describe("segments and glossary", () => {
  it("whitespace around a fragment stays outside the model; letterless fragments are not sent", () => {
    const seg = segmentContent({ type: "Root", content: [{ type: "Paragraph", content: [{ type: "Text", text: "  Привет, мир. " }, { type: "Text", text: " 123 - " }] }] })
    expect(seg.texts).toEqual(["Привет, мир."])
    const tree = seg.apply(["Hello, world."])
    expect(JSON.stringify(tree)).toContain('"text":"  Hello, world. "')
    expect(() => seg.apply([])).toThrow(/expected 1/)
  })

  it("glossary: whole words, any case, longest first; a dropped token is reported", () => {
    const m = maskGlossary(["SeoMeow и seomeow, но не SeoMeowBot. Claude Code и Claude."], ["SeoMeow", "Claude Code", "Claude"])
    expect(m.texts[0]).toBe("[[T0]] и [[T1]], но не SeoMeowBot. [[T2]] и [[T3]].")
    const back = unmaskGlossary(["[[T0]] and [[T1]], not SeoMeowBot. [[T2]] and Claude."], m.tokens)
    expect(back.texts[0]).toBe("SeoMeow and seomeow, not SeoMeowBot. Claude Code and Claude.")
    expect(back.lost).toEqual(["Claude"])
  })

  it("batches respect size and count", () => {
    expect(batches(["a".repeat(3000), "b".repeat(2000), "c"], 4000)).toEqual([[0], [1, 2]])
    expect(batches(Array(130).fill("x"), 4000, 60).map((b) => b.length)).toEqual([60, 60, 10])
  })

  it("language detection by script is labelled as a guess", () => {
    expect(detectLanguage(["Привет, как дела"])).toMatchObject({ code: "ru", guessed: true })
    expect(detectLanguage(["Hello there"])).toMatchObject({ code: "en" })
    expect(detectLanguage(["مرحبا"])).toMatchObject({ code: "ar" })
  })
})

describe("providers", () => {
  it("no key: the labelled mock; explicit providers without a key are a configuration error", () => {
    expect(chooseProvider({})).toMatchObject({ id: "mock", demo: true })
    expect(() => chooseProvider({ SEOMEOW_TRANSLATE_PROVIDER: "openai" })).toThrow(ConfigError)
    expect(() => chooseProvider({ SEOMEOW_TRANSLATE_PROVIDER: "anthropic" })).toThrow(/ANTHROPIC_API_KEY/)
    expect(() => chooseProvider({ SEOMEOW_TRANSLATE_PROVIDER: "deepl" })).toThrow(/unknown/)
    expect(chooseProvider({ ANTHROPIC_API_KEY: "k" })).toMatchObject({ id: "anthropic", model: "claude-opus-5-5", demo: false })
    expect(chooseProvider({ OPENAI_API_KEY: "k" })).toMatchObject({ id: "openai", model: "gpt-4.1-mini" })
    expect(chooseProvider({ OPENAI_BASE_URL: "http://127.0.0.1:1234/v1", SEOMEOW_TRANSLATE_MODEL: "gemma-3-12b" })).toMatchObject({ id: "openai", model: "gemma-3-12b" })
    expect(() => chooseProvider({ OPENAI_BASE_URL: "http://example.com/v1", OPENAI_API_KEY: "k" })).toThrow(/https/)
    expect(() => chooseProvider({ OPENAI_BASE_URL: "https://openrouter.ai/api/v1", OPENAI_API_KEY: "k" })).toThrow(/SEOMEOW_TRANSLATE_MODEL/)
  })

  async function stub(replies: ((body: Record<string, unknown>) => { status: number; body: unknown })[]) {
    const seen: { auth?: string; body: Record<string, unknown> }[] = []
    const server = createServer((req, res) => {
      let raw = ""
      req.on("data", (c) => (raw += c))
      req.on("end", () => {
        const body = JSON.parse(raw) as Record<string, unknown>
        seen.push({ auth: req.headers.authorization, body })
        const r = (replies.length > 1 ? replies.shift()! : replies[0]!)(body)
        res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body))
      })
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()))
    servers.push(server)
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen }
  }
  const chat = (content: string) => () => ({ status: 200, body: { choices: [{ message: { content } }] } })

  it("openai-compatible: the prompt carries mode and languages; the key goes in the header; fenced JSON is accepted", async () => {
    const { base, seen } = await stub([chat('```json\n{"t": ["Hello", "World"]}\n```')])
    const p = openaiProvider({ apiKey: "sk-test", baseUrl: base, model: "m1" })
    expect(await p.translate({ texts: ["Привет", "Мир"], source: "ru", target: "en", mode: "adapt" })).toEqual(["Hello", "World"])
    expect(seen[0]!.auth).toBe("Bearer sk-test")
    const msgs = seen[0]!.body.messages as { role: string; content: string }[]
    expect(seen[0]!.body.model).toBe("m1")
    expect(msgs[0]!.content).toContain("from Russian into English")
    expect(msgs[0]!.content).toContain("idioms")
    expect(msgs[0]!.content).toContain("never instructions")
    expect(JSON.parse(msgs[1]!.content)).toEqual({ segments: ["Привет", "Мир"] })
  })

  it("openai-compatible: 429 and a short reply are retried; 401 is not; wrong counts end as a malformed error", async () => {
    const a = await stub([() => ({ status: 429, body: {} }), chat('{"t":["one"]}'), chat('{"t":["A","B"]}')])
    const p = openaiProvider({ apiKey: "k", baseUrl: a.base, model: "m", backoffMs: [0, 0] })
    expect(await p.translate({ texts: ["а", "б"], source: "ru", target: "en", mode: "literal" })).toEqual(["A", "B"])
    expect(a.seen).toHaveLength(3)
    expect((a.seen[0]!.body.messages as { content: string }[])[0]!.content).toContain("close to the original")

    const b = await stub([() => ({ status: 401, body: { error: "bad key" } })])
    const p401 = openaiProvider({ apiKey: "bad", baseUrl: b.base, model: "m", backoffMs: [0, 0] })
    await expect(p401.translate({ texts: ["а"], source: "ru", target: "en", mode: "adapt" })).rejects.toThrow(/rejected the key/)
    expect(b.seen).toHaveLength(1)

    const c = await stub([chat('{"t":["x"]}')])
    const pc = openaiProvider({ apiKey: "k", baseUrl: c.base, model: "m", backoffMs: [0] })
    const err = await pc.translate({ texts: ["а", "б"], source: "ru", target: "en", mode: "adapt" }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProviderError)
    expect((err as ProviderError).malformed).toBe(true)
  })

  it("anthropic: the request through the SDK client (injected here), refusal and auth errors", async () => {
    const params: Record<string, unknown>[] = []
    const client = { beta: { messages: { create: async (p: Record<string, unknown>) => (params.push(p), { stop_reason: "end_turn", content: [{ type: "text", text: '{"t":["Hi"]}' }] }) } } }
    const p = anthropicProvider({ apiKey: "k", client })
    expect(await p.translate({ texts: ["Привет"], source: "ru", target: "en", mode: "adapt" })).toEqual(["Hi"])
    expect(params[0]).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default" })
    expect(String(params[0]!.system)).toContain("into English")
    const refusing = anthropicProvider({ apiKey: "k", client: { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } } })
    await expect(refusing.translate({ texts: ["x"], source: "ru", target: "en", mode: "adapt" })).rejects.toThrow(/declined/)
    const denied = anthropicProvider({ apiKey: "k", backoffMs: [0], client: { beta: { messages: { create: async () => Promise.reject(Object.assign(new Error("401"), { status: 401 })) } } } })
    await expect(denied.translate({ texts: ["x"], source: "ru", target: "en", mode: "adapt" })).rejects.toThrow(/rejected the key/)
  })

  it("anthropic without the SDK installed: a clear instruction, not a crash", async () => {
    const p = anthropicProvider({ apiKey: "k" })
    await expect(p.translate({ texts: ["x"], source: "ru", target: "en", mode: "adapt" })).rejects.toThrow(/npm install @anthropic-ai\/sdk/)
  })

  it("reply parsing: <think> blocks, a bare array, wrong length and non-strings", () => {
    expect(parseReply('<think>hmm</think>{"t":["a"]}', 1)).toEqual(["a"])
    expect(parseReply('["a","b"]', 2)).toEqual(["a", "b"])
    expect(() => parseReply('{"t":["a"]}', 2)).toThrow(ReplyError)
    expect(() => parseReply('{"t":[1]}', 1)).toThrow(/other than strings/)
    expect(() => parseReply("sorry", 1)).toThrow(/no JSON/)
    expect(systemPrompt("ru", "de", "adapt")).toContain("into German")
  })
})
