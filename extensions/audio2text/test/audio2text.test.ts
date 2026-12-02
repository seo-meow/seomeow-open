import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { main } from "../src/cli.js"
import { checkBlogUrl } from "../src/net.js"
import { FIXTURE_BLOG, fixtureBlogFetch, mp4, oggOpus } from "../src/fixtures.js"
import { candidateNumbers, download, familyOf, inspect, mediaUrl, MediaError, mp4Info, oggDuration, probe } from "../src/media.js"
import { blockHtml, jsonLd, jsonLdScript, paragraphs, resourceJson, summaryLabel } from "../src/render.js"
import { Audio2Text, ConfirmationNeeded, ExtensionOffError } from "../src/service.js"
import { checkSettings, defaults, Installation, memoryStore, SettingsError } from "../src/state.js"
import { type TranscriptRecord, TranscriptStore } from "../src/store.js"
import { chooseProvider, clock, ConfigError, joinPieces, mockProvider, openaiProvider, type SttProvider, whisperCppProvider } from "../src/stt.js"

const HOST = "demo-blog.seomeow.com"
const NOW = () => new Date("2026-12-01T10:00:00Z")

/** A stand-in engine: records every call, answers a fixed transcript. */
function stubEngine(opts: { local?: boolean; fail?: boolean; text?: string } = {}): SttProvider & { calls: number[] } {
  const calls: number[] = []
  return {
    id: "openai",
    model: "stub-whisper",
    demo: false,
    local: opts.local ?? true,
    calls,
    async transcribe(input) {
      calls.push(input.number)
      if (opts.fail) throw new Error("engine down")
      const text = opts.text ?? `Текст записи ${input.number}. Вторая фраза.`
      return { text, language: "ru", segments: [{ start: 0, end: 2, text: `Текст записи ${input.number}.` }, { start: 5, end: 7, text: "Вторая фраза." }] }
    },
  }
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "a2t-test-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function service(over: Partial<ConstructorParameters<typeof Audio2Text>[0]> & { engine?: SttProvider } = {}) {
  const installation = over.installation ?? new Installation(memoryStore(), NOW)
  const store = over.store ?? new TranscriptStore(join(dir, "transcripts"))
  const engine = over.engine ?? stubEngine()
  const svc = new Audio2Text({ blog: FIXTURE_BLOG, installation, store, outDir: join(dir, "out"), provider: () => engine, fetch: over.fetch ?? fixtureBlogFetch(), now: NOW, ...over })
  return { svc, installation, store, engine }
}

describe("media: lengths and shapes read from the container, no decoding", () => {
  it("OGG Opus length is the last granule minus pre-skip over 48 kHz", () => {
    expect(oggDuration(oggOpus(203.5))).toBeCloseTo(203.5, 2)
    expect(oggDuration(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it("MP4 length from mvhd, a square video track is a round video", () => {
    expect(mp4Info(mp4(18, 384, 384))).toEqual({ durationSec: 18, width: 384, height: 384 })
    expect(mp4Info(mp4(125, 640, 360))?.width).toBe(640)
    expect(mp4Info(oggOpus(5))).toBeNull()
  })

  it("kinds: audio/ogg is a voice message, video/mp4 is a video or a round video after reading, images are not recordings", async () => {
    expect(familyOf("audio/ogg")).toBe("voice")
    expect(familyOf("audio/mpeg")).toBe("audio")
    expect(familyOf("video/mp4; codecs=avc1")).toBe("video")
    expect(familyOf("image/jpeg")).toBeNull()
    const base = { number: 1, url: "", size: null }
    expect((await inspect(mp4(18, 384, 384), { ...base, contentType: "video/mp4", family: "video" })).kind).toBe("video_note")
    expect((await inspect(mp4(30, 1280, 720), { ...base, contentType: "video/mp4", family: "video" })).kind).toBe("video")
  })

  it("audio files get their length from ffprobe; without ffprobe the length is unknown", async () => {
    const exec = async () => ({ stdout: "61.2\n", stderr: "" })
    expect((await inspect(new Uint8Array([1]), { number: 1, url: "", size: null, contentType: "audio/mpeg", family: "audio" }, exec)).durationSec).toBe(61.2)
    const missing = async () => {
      throw new Error("ENOENT")
    }
    expect((await inspect(new Uint8Array([1]), { number: 1, url: "", size: null, contentType: "audio/mpeg", family: "audio" }, missing)).durationSec).toBeNull()
  })

  it("the file address is built from the blog origin and a number only", () => {
    expect(mediaUrl("https://a.seomeow.com/post/x?y=1", 192)).toBe("https://a.seomeow.com/cdn/m/192")
    for (const bad of [0, -1, 1.5, Number.NaN, 2 ** 40]) expect(() => mediaUrl(FIXTURE_BLOG, bad)).toThrow(MediaError)
    expect(candidateNumbers("192-pmef", ["192", "abc", "../1", "193"])).toEqual([192, 193])
    expect(candidateNumbers("no-number", [])).toEqual([])
  })

  it("probe: a one-byte range request, redirects refused, 404 and images are not recordings", async () => {
    const calls: string[] = []
    const f = fixtureBlogFetch({ calls, redirect: { "/cdn/m/13": "https://evil.example/x" } })
    expect(await probe(f, FIXTURE_BLOG, 12)).toMatchObject({ family: "voice", contentType: "audio/ogg", size: oggOpus(100).length })
    expect(calls).toEqual(["RANGE /cdn/m/12"])
    expect(await probe(f, FIXTURE_BLOG, 15)).toBeNull()
    expect(await probe(f, FIXTURE_BLOG, 999)).toBeNull()
    await expect(probe(f, FIXTURE_BLOG, 13)).rejects.toMatchObject({ reason: "redirect" })
  })

  it("download stops at the size limit (declared and while reading)", async () => {
    await expect(download(fixtureBlogFetch(), `${FIXTURE_BLOG}/cdn/m/12`, 10)).rejects.toMatchObject({ reason: "too_large" })
    const undeclared = (async () => new Response(new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array(8)), c.enqueue(new Uint8Array(8)), c.close()) }), { status: 200 })) as unknown as typeof fetch
    await expect(download(undeclared, "https://x.seomeow.com/cdn/m/1", 10)).rejects.toMatchObject({ reason: "too_large" })
    expect((await download(fixtureBlogFetch(), `${FIXTURE_BLOG}/cdn/m/12`, 10_000)).length).toBe(oggOpus(100).length)
  })

  it("download gives up after the timeout instead of hanging on a stalled CDN", async () => {
    // Four bytes, then nothing: the stream never ends until the signal aborts it.
    const stalled = (async (_u: string, init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(4))
            init.signal?.addEventListener("abort", () => c.error(new Error("aborted")))
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch
    await expect(download(stalled, "https://x.seomeow.com/cdn/m/1", 1000, 50)).rejects.toMatchObject({ reason: "timeout" })
  })
})

describe("blog address", () => {
  it("a channel username, @name or t.me link is the channel's blog; a host or URL is kept; http only on loopback", () => {
    // Found on a live run: SEOMEOW_AUDIO2TEXT_BLOG=alexandr-palchikov went to https://alexandr-palchikov and failed.
    expect(checkBlogUrl("alexandr-palchikov")).toBe("https://alexandr-palchikov.seomeow.com")
    expect(checkBlogUrl("@Alexandr_Palchikov")).toBe("https://alexandr-palchikov.seomeow.com")
    expect(checkBlogUrl("https://t.me/Alexandr_Palchikov")).toBe("https://alexandr-palchikov.seomeow.com")
    expect(checkBlogUrl("themistervo.seomeow.com")).toBe("https://themistervo.seomeow.com")
    expect(checkBlogUrl("https://blog.example.org/post/1")).toBe("https://blog.example.org")
    expect(checkBlogUrl("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787")
    expect(() => checkBlogUrl("http://alexandr-palchikov.seomeow.com")).toThrow(/https/)
    expect(() => checkBlogUrl("https://u:p@x.seomeow.com")).toThrow(/user or password/)
    expect(() => checkBlogUrl("not a name!")).toThrow(/not a blog address/)
  })
})

describe("settings: the manifest's schema", () => {
  it("defaults are the manifest's: voice and round videos, 10 minutes, collapsed, no archive", () => {
    expect(defaults()).toEqual({ media_kinds: ["voice", "video_note"], max_duration_minutes: 10, display: "collapsed", transcribe_archive: false })
  })

  it("bad values are refused", () => {
    const inst = new Installation(memoryStore())
    expect(() => inst.set("media_kinds", "podcast")).toThrow(SettingsError)
    expect(() => inst.set("max_duration_minutes", "61")).toThrow(SettingsError)
    expect(() => inst.set("display", "hidden")).toThrow(SettingsError)
    expect(() => inst.set("nope", "1")).toThrow(SettingsError)
    expect(() => checkSettings({ media_kinds: [] })).toThrow(SettingsError)
  })
})

describe("service on a made-up blog", () => {
  it("happy path: finds the voice message and the round video, skips images, transcribes once, writes block, JSON-LD and resource", async () => {
    const { svc, installation, engine } = service()
    installation.enable()
    installation.set("transcribe_archive", "true")
    const r = await svc.transcribe({ limit: 10 })
    expect(r.transcribed.map((i) => [i.number, i.kind])).toEqual([
      [14, "video_note"],
      [12, "voice"],
    ])
    expect(r.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ number: 16, reason: "too_long" }),
        expect.objectContaining({ number: 13, kind: "video", reason: "kind_not_selected" }),
      ]),
    )
    expect(r.skipped.map((s) => s.number)).not.toContain(15)
    expect((engine as ReturnType<typeof stubEngine>).calls).toEqual([14, 12])
    const site = svc.siteDir
    const block = readFileSync(join(site, "blocks", "12-mysli-vslukh.html"), "utf8")
    expect(block).toContain("Расшифровка голосового · 1:40")
    expect(block).toContain("Сделана автоматически, возможны ошибки.")
    expect(block).toContain("<details")
    expect(block).not.toContain(" open")
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*)<\/script>/.exec(block)![1]!)
    expect(ld).toMatchObject({ "@type": "BlogPosting", "@id": `${FIXTURE_BLOG}/post/12-mysli-vslukh`, associatedMedia: [{ "@type": "AudioObject", duration: "PT1M40S", contentUrl: `${FIXTURE_BLOG}/cdn/m/12`, inLanguage: "ru" }] })
    expect(ld.associatedMedia[0].transcript).toContain("Текст записи 12")
    const res = JSON.parse(readFileSync(join(site, "resources", "14-utro.json"), "utf8"))
    expect(res.resources[0]).toMatchObject({ type: "TgMediaResource", id: "14", kind: "video_note", durationSec: 18, demo: false })
    expect(readFileSync(join(site, "index.html"), "utf8")).toContain("Расшифровки записей: Демо-блог")
  })

  it("video: VideoObject with the CDN preview frame", async () => {
    const { svc, installation } = service()
    installation.enable()
    installation.set("transcribe_archive", "true")
    installation.set("media_kinds", "video")
    const r = await svc.transcribe({})
    expect(r.transcribed.map((i) => i.number)).toEqual([13])
    const ld = JSON.parse(/ld\+json">(.*)<\/script>/.exec(readFileSync(join(svc.siteDir, "blocks", "13-kak-my-zapuskali-produkt.html"), "utf8"))![1]!)
    expect(ld.associatedMedia[0]).toMatchObject({ "@type": "VideoObject", thumbnailUrl: `${FIXTURE_BLOG}/cdn/m/13/p.jpg`, duration: "PT2M5S" })
  })

  it("off (the default): no request, no engine call, exit 3", async () => {
    const calls: string[] = []
    const { svc, engine } = service({ fetch: fixtureBlogFetch({ calls }) })
    await expect(svc.scan()).rejects.toBeInstanceOf(ExtensionOffError)
    await expect(svc.transcribe()).rejects.toBeInstanceOf(ExtensionOffError)
    expect(calls).toEqual([])
    expect((engine as ReturnType<typeof stubEngine>).calls).toEqual([])
    const lines: string[] = []
    const code = await main(["transcribe"], { SEOMEOW_AUDIO2TEXT_DATA: join(dir, "d"), SEOMEOW_AUDIO2TEXT_OUT: join(dir, "o") }, (s) => lines.push(s), { fetch: fixtureBlogFetch({ calls }), provider: engine })
    expect(code).toBe(3)
    expect(calls).toEqual([])
  })

  it("archive: posts from before the switch-on are skipped until transcribe_archive, a named slug is the owner's choice", async () => {
    const { svc, installation, engine } = service()
    installation.enable()
    const r = await svc.transcribe({})
    expect(r.transcribed).toEqual([])
    // 13 is a video: it could be a round video until it is read, so it waits for the archive rule too
    expect(r.skipped.filter((s) => s.reason === "archive_off").map((s) => s.number)).toEqual([16, 14, 13, 12])
    const one = await svc.transcribe({ slugs: ["12-mysli-vslukh"] })
    expect(one.transcribed.map((i) => i.number)).toEqual([12])
    expect((engine as ReturnType<typeof stubEngine>).calls).toEqual([12])
  })

  it("new posts after the switch-on go on their own", async () => {
    const extra = [{ n: 20, slug: "20-novoe-golosovoe", title: "Новое", text: "Новое", createdAt: "2026-12-01T11:00:00Z", media: { type: "audio/ogg", bytes: oggOpus(30) } }]
    const { svc, installation } = service({ fetch: fixtureBlogFetch({ extra }) })
    installation.enable()
    const r = await svc.transcribe({})
    expect(r.transcribed.map((i) => i.number)).toEqual([20])
  })

  it("a paid remote engine needs --confirm for the archive, a local one does not", async () => {
    const remote = stubEngine({ local: false })
    const { svc, installation } = service({ engine: remote })
    installation.enable()
    installation.set("transcribe_archive", "true")
    const err = await svc.transcribe({}).catch((e) => e)
    expect(err).toBeInstanceOf(ConfirmationNeeded)
    expect((err as ConfirmationNeeded).summary.recordings).toBe(4)
    expect(remote.calls).toEqual([])
    const ok = await svc.transcribe({ confirm: true })
    expect(ok.transcribed.length).toBe(2)
  })

  it("stored transcripts are reused: a second run and a rebuild call no engine; --force does", async () => {
    const { svc, installation, engine } = service()
    installation.enable()
    installation.set("transcribe_archive", "true")
    await svc.transcribe({})
    const again = await svc.transcribe({})
    expect(again.transcribed).toEqual([])
    expect(again.kept.map((k) => k.number)).toEqual([14, 12])
    expect((engine as ReturnType<typeof stubEngine>).calls).toEqual([14, 12])
    await svc.transcribe({ force: true, slugs: ["12-mysli-vslukh"] })
    expect((engine as ReturnType<typeof stubEngine>).calls).toEqual([14, 12, 12])
  })

  it("off removes the output and keeps settings and transcripts; on again brings them back without the engine", async () => {
    const { svc, installation, engine, store } = service()
    installation.enable()
    installation.set("transcribe_archive", "true")
    installation.set("display", "expanded")
    await svc.transcribe({})
    installation.disable()
    expect(svc.build()).toEqual([])
    expect(existsSync(svc.siteDir)).toBe(false)
    expect(store.list(HOST).length).toBe(2)
    installation.enable()
    expect(installation.settings()).toMatchObject({ display: "expanded", transcribe_archive: true })
    svc.build()
    expect(readFileSync(join(svc.siteDir, "blocks", "12-mysli-vslukh.html"), "utf8")).toContain(" open>")
    expect((engine as ReturnType<typeof stubEngine>).calls).toEqual([14, 12])
  })

  it("errors: a CDN failure or an engine failure is reported per recording, the run goes on; a dead blog is a blog error", async () => {
    const { svc, installation } = service({ fetch: fixtureBlogFetch({ fail: { "/cdn/m/14": 500 } }) })
    installation.enable()
    installation.set("transcribe_archive", "true")
    const r = await svc.transcribe({})
    expect(r.transcribed.map((i) => i.number)).toEqual([12])
    expect(r.cdnUnavailable).toBe(1)

    const broken = service({ engine: stubEngine({ fail: true }), store: new TranscriptStore(join(dir, "other")) })
    broken.installation.enable()
    broken.installation.set("transcribe_archive", "true")
    const f = await broken.svc.transcribe({})
    expect(f.failed.map((i) => [i.number, i.reason])).toEqual([
      [14, "engine_error"],
      [12, "engine_error"],
    ])

    const dead = service({ fetch: fixtureBlogFetch({ fail: { "/api/v1/posts": 503 } }) })
    dead.installation.enable()
    await expect(dead.svc.transcribe({})).rejects.toThrow(/post list/)
  })

  it("a file over the size limit is skipped before download; the per-run minutes cap stops sending", async () => {
    const calls: string[] = []
    const small = service({ fetch: fixtureBlogFetch({ calls }), maxBytes: 10 })
    small.installation.enable()
    small.installation.set("transcribe_archive", "true")
    const r = await small.svc.transcribe({})
    expect(r.skipped.filter((s) => s.reason === "too_large").length).toBeGreaterThanOrEqual(2)
    expect(calls.filter((c) => c === "/cdn/m/12")).toEqual([])

    const capped = service({ maxMinutesPerRun: 1 })
    capped.installation.enable()
    capped.installation.set("transcribe_archive", "true")
    const c = await capped.svc.transcribe({})
    expect(c.transcribed.map((i) => i.number)).toEqual([14])
    expect(c.skipped.find((s) => s.number === 12)?.reason).toBe("run_limit")
  })

  it("hide keeps the transcript and takes it off the page and out of JSON-LD", async () => {
    const { svc, installation, store } = service()
    installation.enable()
    installation.set("transcribe_archive", "true")
    await svc.transcribe({})
    store.setHidden(HOST, "12-mysli-vslukh", true)
    svc.build()
    expect(existsSync(join(svc.siteDir, "blocks", "12-mysli-vslukh.html"))).toBe(false)
    expect(readFileSync(join(svc.siteDir, "index.html"), "utf8")).toContain("Расшифровка скрыта владельцем.")
    expect(store.list(HOST).find((r) => r.number === 12)?.hidden).toBe(true)
    await svc.transcribe({ force: true, slugs: ["12-mysli-vslukh"] })
    expect(store.list(HOST).find((r) => r.number === 12)?.hidden).toBe(true)
  })
})

describe("no key, no engine: a clearly marked demo", () => {
  it("chooseProvider falls back to the mock; the mock text says it is not a transcript and gets no JSON-LD", async () => {
    const p = chooseProvider({})
    expect(p).toMatchObject({ id: "mock", demo: true })
    const { svc, installation } = service({ engine: mockProvider() })
    installation.enable()
    installation.set("transcribe_archive", "true")
    const r = await svc.transcribe({})
    expect(r.demo).toBe(true)
    const block = readFileSync(join(svc.siteDir, "blocks", "12-mysli-vslukh.html"), "utf8")
    expect(block).toContain('data-demo="true"')
    expect(block).toContain("это не текст записи")
    expect(block).not.toContain("ld+json")
    expect(readFileSync(join(svc.siteDir, "index.html"), "utf8")).toContain("Демо-режим")
  })

  it("the demo command runs the whole flow offline with exit 0", async () => {
    const lines: string[] = []
    const code = await main(["demo"], { SEOMEOW_AUDIO2TEXT_OUT: join(dir, "o") }, (s) => lines.push(s), { fetch: fixtureBlogFetch() })
    expect(code).toBe(0)
    const report = JSON.parse(readFileSync(join(dir, "o", "demo", "report.json"), "utf8"))
    expect(report.transcribed.map((i: { number: number }) => i.number)).toEqual([14, 13, 12])
    expect(existsSync(join(dir, "o", "demo", HOST, "index.html"))).toBe(true)
  })
})

describe("engines", () => {
  it("openai-compatible: multipart file and model, verbose_json parsed, key never needed on 127.0.0.1, https otherwise", async () => {
    let seen: { url: string; auth: string | null; form: FormData } | null = null
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get("authorization"), form: init.body as FormData }
      return new Response(JSON.stringify({ text: " Привет ", language: "russian", segments: [{ start: 0, end: 1.2, text: " Привет " }] }), { status: 200 })
    }) as unknown as typeof fetch
    const p = openaiProvider({ OPENAI_BASE_URL: "http://127.0.0.1:8178/v1" }, f)
    expect(p.local).toBe(true)
    const t = await p.transcribe({ bytes: oggOpus(1), contentType: "audio/ogg", kind: "voice", durationSec: 1, number: 7 })
    expect(t).toEqual({ text: "Привет", language: "ru", segments: [{ start: 0, end: 1.2, text: " Привет " }] })
    expect(seen!.url).toBe("http://127.0.0.1:8178/v1/audio/transcriptions")
    expect(seen!.auth).toBeNull()
    expect(seen!.form.get("model")).toBe("whisper-1")
    expect((seen!.form.get("file") as File).name).toBe("m7.ogg")
    expect(() => openaiProvider({ OPENAI_BASE_URL: "http://api.example.com/v1", OPENAI_API_KEY: "k" })).toThrow(ConfigError)
    expect(() => openaiProvider({})).toThrow(/OPENAI_API_KEY/)
    const remote = openaiProvider({ OPENAI_API_KEY: "sk-test" }, f)
    expect(remote.local).toBe(false)
    await remote.transcribe({ bytes: oggOpus(1), contentType: "audio/ogg", kind: "voice", durationSec: 1, number: 7 })
    expect(seen!.auth).toBe("Bearer sk-test")
  })

  it("openai-compatible: an error answer or empty text is an engine error", async () => {
    const bad = (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch
    await expect(openaiProvider({ OPENAI_API_KEY: "k" }, bad).transcribe({ bytes: new Uint8Array(1), contentType: "audio/ogg", kind: "voice", durationSec: 1, number: 1 })).rejects.toThrow(/429/)
    const empty = (async () => new Response(JSON.stringify({ text: "" }), { status: 200 })) as unknown as typeof fetch
    await expect(openaiProvider({ OPENAI_API_KEY: "k" }, empty).transcribe({ bytes: new Uint8Array(1), contentType: "audio/ogg", kind: "voice", durationSec: 1, number: 1 })).rejects.toThrow(/no text/)
  })

  it("whisper.cpp: ffmpeg to 16 kHz WAV, whisper-cli with the model, JSON segments in seconds", async () => {
    const model = join(dir, "ggml-test.bin")
    writeFileSync(model, "x")
    const runs: string[][] = []
    const exec = async (cmd: string, args: string[]) => {
      runs.push([cmd, ...args])
      if (cmd === "whisper-cli") {
        const of = args[args.indexOf("-of") + 1]!
        writeFileSync(`${of}.json`, JSON.stringify({ result: { language: "ru" }, transcription: [{ offsets: { from: 0, to: 5000 }, text: " Мысли вслух." }, { offsets: { from: 5200, to: 9000 }, text: " Из Петербурга." }] }))
      }
      return { stdout: "", stderr: "" }
    }
    const p = whisperCppProvider({ SEOMEOW_AUDIO2TEXT_WHISPER_MODEL: model }, exec)
    expect(p).toMatchObject({ id: "whispercpp", model: "ggml-test.bin", local: true, demo: false })
    const t = await p.transcribe({ bytes: oggOpus(9), contentType: "audio/ogg", kind: "voice", durationSec: 9, number: 192 })
    expect(t.text).toBe("Мысли вслух. Из Петербурга.")
    expect(t.segments[1]).toEqual({ start: 5.2, end: 9, text: " Из Петербурга." })
    expect(runs[0]![0]).toBe("ffmpeg")
    expect(runs[0]).toEqual(expect.arrayContaining(["-ar", "16000", "-ac", "1"]))
    expect(runs[1]).toEqual(expect.arrayContaining(["-m", model, "-l", "auto", "-oj"]))
    expect(() => whisperCppProvider({})).toThrow(ConfigError)
    expect(() => whisperCppProvider({ SEOMEOW_AUDIO2TEXT_WHISPER_MODEL: join(dir, "missing.bin") })).toThrow(/no model file/)
  })

  it("whisper.cpp missing ffmpeg is a clear engine error", async () => {
    const model = join(dir, "m.bin")
    writeFileSync(model, "x")
    const exec = async () => {
      throw new Error("spawn ffmpeg ENOENT")
    }
    await expect(whisperCppProvider({ SEOMEOW_AUDIO2TEXT_WHISPER_MODEL: model }, exec).transcribe({ bytes: new Uint8Array(1), contentType: "audio/ogg", kind: "voice", durationSec: 1, number: 1 })).rejects.toThrow(/ffmpeg/)
  })
})

describe("render", () => {
  const rec = (over: Partial<TranscriptRecord> = {}): TranscriptRecord => ({
    number: 5,
    slug: "5-x",
    postId: "p5",
    postUrl: "https://a.seomeow.com/post/5-x",
    title: "Заголовок",
    createdAt: "2026-11-01T00:00:00Z",
    kind: "voice",
    contentType: "audio/ogg",
    size: 10,
    durationSec: 203,
    mediaUrl: "https://a.seomeow.com/cdn/m/5",
    provider: "whispercpp",
    model: "ggml-small.bin",
    demo: false,
    text: "a",
    segments: [],
    transcribedAt: "2026-12-01T00:00:00Z",
    ...over,
  })

  it("escapes engine text in HTML and in JSON-LD", () => {
    const evil = rec({ text: '</script><script>alert(1)</script>"&', segments: [{ start: 0, end: 1, text: "<img src=x onerror=alert(1)>" }] })
    const html = blockHtml(evil, "collapsed")
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
    const script = jsonLdScript(jsonLd([evil])!)
    expect(script.match(/<\/script>/g)?.length).toBe(1)
    expect(script).not.toContain("<script>alert")
  })

  it("labels, clock, paragraphs by pauses", () => {
    expect(summaryLabel(rec())).toBe("Расшифровка голосового · 3:23")
    expect(summaryLabel(rec({ kind: "video_note", durationSec: 18 }))).toBe("Расшифровка кружка · 0:18")
    expect(clock(3725)).toBe("1:02:05")
    expect(paragraphs([{ start: 0, end: 1, text: " a" }, { start: 1.2, end: 2, text: " b" }, { start: 4, end: 5, text: " c" }], "")).toEqual([
      { start: 0, text: "a b" },
      { start: 4, text: "c" },
    ])
    // a word cut between two pieces stays one word (whisper-server: "шиз" + "отеория")
    expect(paragraphs([{ start: 0, end: 1, text: " шиз" }, { start: 1, end: 2, text: "отеория\n" }], "")[0]!.text).toBe("шизотеория")
    expect(joinPieces([" Good morning.\n", " Mr.", " Vo"])).toBe("Good morning. Mr. Vo")
  })

  it("demo and hidden records never reach JSON-LD or the resource", () => {
    expect(jsonLd([rec({ demo: true })])).toBeNull()
    expect(jsonLd([rec({ hidden: true })])).toBeNull()
    expect(resourceJson([rec({ hidden: true })]).resources).toEqual([])
  })
})

describe("the blog is saved once and every later command uses it (0.1.1)", () => {
  const BLOG = `https://${HOST}`
  // The API source with the offline blog: the same path a real channel takes, no network.
  function cli(extra: Record<string, string> = {}) {
    const calls: string[] = []
    const env = { SEOMEOW_AUDIO2TEXT_DATA: join(dir, "d"), SEOMEOW_AUDIO2TEXT_OUT: join(dir, "o"), ...extra }
    const run = async (argv: string[], over: { env?: Record<string, string> } = {}) => {
      const lines: string[] = []
      const code = await main(argv, { ...env, ...over.env }, (s) => lines.push(s), { fetch: fixtureBlogFetch({ calls }), provider: stubEngine(), now: NOW })
      return { code, out: lines.join("\n") }
    }
    return { run, calls, site: join(dir, "o", HOST), state: () => JSON.parse(readFileSync(join(dir, "d", "state.json"), "utf8")) }
  }

  it("enable --blog saves it; transcribe, hide, build, disable and enable without --blog act on that blog", async () => {
    const { run, site, state } = cli()
    expect((await run(["enable", "--blog", HOST])).out).toContain(`blog saved: ${BLOG}`)
    expect(state().blog).toBe(BLOG)
    expect((await run(["set", "transcribe_archive", "true"])).code).toBe(0)
    expect((await run(["set", "display", "expanded"])).code).toBe(0)
    expect((await run(["transcribe"])).code).toBe(0)
    expect(existsSync(join(site, "blocks", "12-mysli-vslukh.html"))).toBe(true)

    // The verifier's case: hide without --blog answered "no stored transcript" for any other channel.
    const hide = await run(["hide", "12-mysli-vslukh"])
    expect(hide.code).toBe(0)
    expect(hide.out).toContain("hidden (kept)")
    expect(existsSync(join(site, "blocks", "12-mysli-vslukh.html"))).toBe(false)
    expect((await run(["show", "12-mysli-vslukh"])).code).toBe(0)
    expect((await run(["build"])).out).toContain(site)

    // disable said "the output folder is removed" but left it on disk for any blog but the default.
    const off = await run(["disable"])
    expect(off.out).toContain(`output removed: ${site}`)
    expect(existsSync(site)).toBe(false)
    expect(state()).toMatchObject({ enabled: false, blog: BLOG, settings: { display: "expanded", transcribe_archive: true } })

    // enable said "no transcripts yet" while two were stored.
    const on = await run(["enable"])
    expect(on.out).toContain(`${HOST}: 2 in ${site}`)
    expect(on.out).not.toContain("no transcripts yet")
    expect(readFileSync(join(site, "blocks", "12-mysli-vslukh.html"), "utf8")).toContain(" open>")
    expect((await run(["status"])).out).toContain(`blog: ${BLOG} (saved)`)
  })

  it("no blog anywhere: no default channel, exit 2 and not one request", async () => {
    const { run, calls } = cli()
    await run(["enable"])
    for (const cmd of [["scan"], ["transcribe"], ["build"], ["hide", "x"]]) {
      const r = await run(cmd)
      expect(r.code).toBe(2)
      expect(r.out).toContain("no blog set up")
    }
    expect(calls).toEqual([])
    expect((await run(["status"])).out).toContain("blog: not set")
  })

  it("--blog on build, hide or show is for that command only; the environment counts only while none is saved", async () => {
    const { run, state } = cli()
    await run(["enable"], { env: { SEOMEOW_AUDIO2TEXT_BLOG: HOST } })
    expect(state().blog).toBe(BLOG)
    const other = await run(["build", "--blog", "other.seomeow.com"])
    expect(other.out).toContain("for this command only")
    expect(state().blog).toBe(BLOG)
    const env = await run(["status"], { env: { SEOMEOW_AUDIO2TEXT_BLOG: "other.seomeow.com" } })
    expect(env.out).toContain(`blog: ${BLOG} (saved)`)
    expect(env.out).toContain("differs from the saved blog")
    expect((await run(["build", "--blog"])).code).toBe(2)
  })

  it("disable removes the output of every blog with transcripts, enable brings each back, reset clears the saved blog", async () => {
    const { run, site, state } = cli()
    await run(["enable", "--blog", HOST])
    await run(["set", "transcribe_archive", "true"])
    await run(["transcribe"])
    // A second blog transcribed earlier (written straight into the store, as an older run would).
    const store = new TranscriptStore(join(dir, "d", "transcripts"))
    store.put("other.seomeow.com", {
      ...store.list(HOST)[0]!,
      slug: "7-golosovoe",
      postUrl: "https://other.seomeow.com/post/7-golosovoe",
      mediaUrl: "https://other.seomeow.com/cdn/m/7",
      number: 7,
    })
    const otherSite = join(dir, "o", "other.seomeow.com")
    await run(["build", "--blog", "other.seomeow.com"])
    expect(existsSync(join(otherSite, "blocks", "7-golosovoe.html"))).toBe(true)

    await run(["disable"])
    expect(existsSync(site)).toBe(false)
    expect(existsSync(otherSite)).toBe(false)
    const on = await run(["enable"])
    expect(on.out).toContain("other.seomeow.com: 1")
    expect(existsSync(join(otherSite, "blocks", "7-golosovoe.html"))).toBe(true)
    expect(existsSync(join(site, "index.html"))).toBe(true)

    expect((await run(["reset"])).code).toBe(0)
    expect(existsSync(site)).toBe(false)
    expect(existsSync(otherSite)).toBe(false)
    expect(existsSync(join(dir, "d", "state.json"))).toBe(false)
  })

  it("nothing in the code or .env.example points at a real channel by default", () => {
    const root = join(import.meta.dirname, "..")
    for (const f of ["src/cli.ts", "src/service.ts", "src/net.ts", ".env.example"]) expect(readFileSync(join(root, f), "utf8")).not.toContain("alexandr-palchikov")
    expect(readFileSync(join(root, ".env.example"), "utf8")).toMatch(/^SEOMEOW_AUDIO2TEXT_BLOG=$/m)
  })
})

describe("the archive boundary is the first switch-on (0.1.1)", () => {
  it("kept across disable and enable: a post published while off is new and goes on its own; reset clears it", async () => {
    let now = new Date("2026-12-01T10:00:00Z")
    const installation = new Installation(memoryStore(), () => now)
    installation.enable()
    const first = installation.enabledAt
    installation.disable()
    now = new Date("2026-12-05T10:00:00Z")
    installation.enable()
    expect(installation.enabledAt).toBe(first)
    // Published on 2026-12-03, while the extension was off: not archive.
    const extra = [{ n: 21, slug: "21-poka-vyklyucheno", title: "Пока выключено", text: "Пока выключено", createdAt: "2026-12-03T09:00:00Z", media: { type: "audio/ogg", bytes: oggOpus(20) } }]
    const { svc } = service({ installation, fetch: fixtureBlogFetch({ extra }) })
    const r = await svc.transcribe({})
    expect(r.transcribed.map((i) => i.number)).toEqual([21])
    installation.reset()
    expect(installation.enabledAt).toBeUndefined()
  })
})

describe("a paid remote engine is never picked on its own (0.1.1)", () => {
  it("an OPENAI_API_KEY in the environment alone keeps the mock and status says why; a local server or an explicit choice is used", async () => {
    expect(chooseProvider({ OPENAI_API_KEY: "sk-test" })).toMatchObject({ id: "mock" })
    expect(chooseProvider({ OPENAI_BASE_URL: "https://api.groq.com/openai/v1", OPENAI_API_KEY: "k" })).toMatchObject({ id: "mock" })
    expect(chooseProvider({ OPENAI_BASE_URL: "http://127.0.0.1:8178/v1" })).toMatchObject({ id: "openai", local: true })
    expect(chooseProvider({ SEOMEOW_AUDIO2TEXT_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" })).toMatchObject({ id: "openai", local: false })
    const lines: string[] = []
    await main(["status"], { SEOMEOW_AUDIO2TEXT_DATA: join(dir, "d"), SEOMEOW_AUDIO2TEXT_OUT: join(dir, "o"), OPENAI_API_KEY: "sk-test" }, (s) => lines.push(s), { fetch: fixtureBlogFetch() })
    const out = lines.join("\n")
    expect(out).toContain("engine: mock")
    expect(out).toContain("OPENAI_API_KEY is set but not used")
    expect(out).not.toContain("sk-test")
  })
})
