import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import { signWebhookPayload, verifyWebhookSignature } from "@seomeow/sdk"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { seomeowWebhook } from "../receivers/express/server.mjs"
import { removePost, savePost, startReceiver, verifySignature } from "../receivers/node/receiver.mjs"
import { POST as nextPost } from "../receivers/nextjs/app/api/seomeow/route.js"
import { fingerprint, main, watchInterval } from "../src/cli.js"
import { deliver } from "../src/deliver.js"
import { FIXTURE_BLOG, fixtureBlogFetch } from "../src/fixtures.js"
import { guardedFetch } from "../src/blogfetch.js"
import { contentToHtml, safeHref } from "../src/html.js"
import { indexingPlan } from "../src/indexing.js"
import { memoryLog } from "../src/log.js"
import { AddressError, isPrivateAddress, resolveSafe } from "../src/net.js"
import { DEFAULT_SETTINGS, ignoredSettings, resolveSettings, SettingsError } from "../src/settings.js"
import { isSafeSlug } from "../src/slug.js"
import { fileStore, Installation, memoryStore } from "../src/state.js"
import { BlogError, ConfigError, eventId, ExtensionOffError, SiteSync } from "../src/sync.js"
import type { PostChangedEvent } from "../src/types.js"
import { checkOwnership, metaTokens, verifyInstallation } from "../src/verify.js"

const REPO = join(import.meta.dirname, "..", "..", "..")
const SECRET = "whsec_test_0123456789abcdef"

let dir: string
let server: Server
let base: string

async function receiver(opts: { failFirst?: number; secret?: string } = {}) {
  server = await startReceiver({ port: 0, dir: join(dir, "site"), publicUrl: "http://site.test", secret: SECRET, ...opts })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

function installation(extra: Record<string, string> = {}) {
  const inst = new Installation(memoryStore(), { envSecret: SECRET, allowLocal: true })
  inst.enable()
  inst.set("webhook_url", `${base}/seomeow`)
  for (const [k, v] of Object.entries(extra)) inst.set(k, v)
  return inst
}

function service(inst: Installation, version: 1 | 2 = 1, calls?: string[], log = memoryLog()) {
  return { svc: new SiteSync({ blog: FIXTURE_BLOG, installation: inst, log, fetch: fixtureBlogFetch(undefined, version, calls), backoffMs: [0, 0, 0] }), log }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "site-sync-"))
})
afterEach(() => {
  server?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe("manifest and settings", () => {
  it("defaults and keys match registry/extensions/site-sync/extension.yaml; beta, team contributor", () => {
    const { extensions } = loadRegistry(join(REPO, "registry", "extensions"))
    const m = extensions.find((e) => e.id === "site-sync")!
    const props = m.settings!.properties as Record<string, { default?: unknown }>
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) expect(props[k]?.default, k).toBe(v)
    for (const k of Object.keys(props)) expect(["site_url", "webhook_url", "post_url_pattern", "delivery", "publish_mode", "seomeow_indexing", "ownership_verification"]).toContain(k)
    expect(validateSettings(m.settings, { site_url: "https://example.com", delivery: "webhook", webhook_url: "https://example.com/api/seomeow" }).valid).toBe(true)
    expect(m.status).toBe("beta")
    expect(m.contributors).toEqual(["AleksandrPalchikov"])
    expect(m.description.ru).not.toMatch(/\b(ты|вы|твой|ваш|твоём|вашем)\b/i)
    expect(m.description.ru).not.toContain("кода пока нет")
  })

  it("https only; http only for a local receiver with allowLocal; {slug} required in the page pattern", () => {
    const strict = new Installation(memoryStore())
    expect(() => strict.set("webhook_url", "http://example.com/hook")).toThrow(SettingsError)
    expect(() => strict.set("webhook_url", "http://127.0.0.1:9/hook")).toThrow(/SEOMEOW_SITE_SYNC_ALLOW_LOCAL/)
    expect(() => strict.set("webhook_url", "https://user:pw@example.com/")).toThrow(/no user or password/)
    expect(() => strict.set("post_url_pattern", "https://example.com/blog/")).toThrow(/\{slug\}/)
    expect(() => strict.set("delivery", "ftp")).toThrow(/expected one of/)
    strict.set("webhook_url", "https://example.com/api/seomeow")
    expect(strict.settings().webhook_url).toBe("https://example.com/api/seomeow")
    const local = new Installation(memoryStore(), { allowLocal: true })
    local.set("webhook_url", "http://127.0.0.1:9/hook")
    expect(resolveSettings({ seomeow_indexing: "nonsense", delivery: "wordpress" })).toMatchObject({ seomeow_indexing: "keep", delivery: "wordpress" })
  })
})

describe("off by default, turning off and on", () => {
  it("off: no fetch, no delivery; the CLI exits 3", async () => {
    await receiver()
    const inst = new Installation(memoryStore(), { envSecret: SECRET, allowLocal: true })
    const calls: string[] = []
    await expect(service(inst, 1, calls).svc.sync()).rejects.toBeInstanceOf(ExtensionOffError)
    expect(calls).toEqual([])
    const out: string[] = []
    const code = await main(["sync", "--source", "fixture"], { SEOMEOW_SITE_SYNC_STATE: join(dir, "s.json"), SEOMEOW_SITE_SYNC_LOG: join(dir, "l.jsonl") }, (s) => out.push(s))
    expect(code).toBe(3)
    expect(out.join("\n")).toContain("is off")
  })

  it("off and on again keeps settings, secret and delivered posts; reset deletes them", async () => {
    const store = fileStore(join(dir, ".data", "state.json"))
    const inst = new Installation(store, { allowLocal: true })
    inst.enable()
    const secret = inst.secret()!
    await receiver({ secret })
    expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/)
    expect(statSync(join(dir, ".data", "state.json")).mode & 0o777).toBe(0o600)
    inst.set("webhook_url", `${base}/seomeow`)
    inst.set("publish_mode", "draft")
    const first = await service(inst).svc.sync()
    expect(first.failed).toEqual([])
    inst.disable()
    await expect(service(inst).svc.sync()).rejects.toBeInstanceOf(ExtensionOffError)
    const again = new Installation(store, { allowLocal: true })
    again.enable()
    expect(again.secret()).toBe(secret)
    expect(again.settings().publish_mode).toBe("draft")
    expect(Object.keys(again.cursor())).toHaveLength(3)
    const r = await service(again).svc.sync()
    expect(r.unchanged).toBe(3)
    expect(r.created).toEqual([])
    again.reset()
    expect(again.state()).toEqual({ enabled: false, settings: {}, cursor: {} })
  })
})

describe("delivery: happy path, idempotency, edits, removal", () => {
  it("delivers each post once, signed, saved by the receiver with its page address", async () => {
    await receiver()
    const inst = installation({ post_url_pattern: "https://site.test/blog/{slug}/" })
    const { svc, log } = service(inst)
    const r = await svc.sync()
    expect(r.created).toEqual(["10-first-post", "11-second-post", "12-third-post"])
    expect(log.entries.map((e) => e.outcome)).toEqual(["delivered", "delivered", "delivered"])
    expect(inst.cursor()["10-first-post"]!.siteUrl).toBe("http://site.test/blog/10-first-post/")
    const saved = JSON.parse(readFileSync(join(dir, "site", "posts", "10-first-post.json"), "utf8"))
    expect(saved.post.title).toBe("First post")
    expect(saved.post.html).toContain("<strong>Hello from the channel.</strong>")
    expect(saved.post.html).toContain("&lt;script&gt;")
    expect(saved.post.preview_image).toBe("https://demo-site.seomeow.com/cdn/m/10/p.jpg")
    expect(saved.post.seomeow_url).toBe("https://demo-site.seomeow.com/post/10-first-post")
    expect(saved.post.site_url).toBe("https://site.test/blog/10-first-post/")
    expect(saved.post.tags).toEqual(["news"])
    expect(readFileSync(join(dir, "site", "blog", "index.html"), "utf8")).toContain("3 posts delivered")
    // The log has no secret and no signature.
    expect(JSON.stringify(log.entries)).not.toContain(SECRET)
    expect(JSON.stringify(log.entries)).not.toContain("v1=")
    // Second poll: nothing sent.
    const r2 = await svc.sync()
    expect(r2.unchanged).toBe(3)
    expect(log.entries).toHaveLength(3)
  })

  it("a day later with --full: edited, touched-only skipped, removed -> unpublished, new -> created", async () => {
    await receiver()
    const inst = installation()
    await service(inst, 1).svc.sync()
    const { svc, log } = service(inst, 2)
    const r = await svc.sync({ full: true })
    expect(r).toMatchObject({ created: ["13-fourth-post"], edited: ["11-second-post"], unpublished: ["10-first-post"], unchanged: 1, failed: [] })
    expect(log.entries).toHaveLength(3)
    expect(existsSync(join(dir, "site", "posts", "10-first-post.json"))).toBe(false)
    expect(JSON.parse(readFileSync(join(dir, "site", "posts", "11-second-post.json"), "utf8")).post.title).toBe("Second post (edited)")
    expect(inst.cursor()["12-third-post"]!.lastModifiedAt).toBe("2026-12-01T08:05:00Z")
    expect(Object.keys(inst.cursor()).sort()).toEqual(["11-second-post", "12-third-post", "13-fourth-post"])
  })

  it("the same event id twice: the receiver answers duplicate and does not save again", async () => {
    await receiver()
    const inst = installation()
    let first: PostChangedEvent | undefined
    const svc = new SiteSync({ blog: FIXTURE_BLOG, installation: inst, log: memoryLog(), fetch: fixtureBlogFetch(), backoffMs: [0], onEvent: (e) => void (first ??= e) })
    await svc.sync()
    const res = await deliver(first!, { target: `${base}/seomeow`, secret: SECRET, allowLocal: true, backoffMs: [0] })
    expect(res).toMatchObject({ ok: true, duplicate: true, status: 200 })
    expect(first!.id).toBe(eventId(first!.channel_id, first!.data.post_id, "created", inst.cursor()[first!.data.slug]!.hash, "publish"))
  })

  it("publish_mode draft: saved as a draft, no page address", async () => {
    await receiver()
    const inst = installation({ publish_mode: "draft" })
    await service(inst).svc.sync()
    expect(existsSync(join(dir, "site", "drafts", "10-first-post", "index.html"))).toBe(true)
    expect(existsSync(join(dir, "site", "blog", "10-first-post"))).toBe(false)
    expect(inst.cursor()["10-first-post"]!.siteUrl).toBeUndefined()
  })
})

describe("errors and retries", () => {
  it("503 then success: retried with the same event id, one save", async () => {
    await receiver({ failFirst: 2 })
    const inst = installation()
    const { svc, log } = service(inst)
    const r = await svc.sync({ limit: 1 })
    expect(r.created).toEqual(["12-third-post"])
    expect(log.entries.map((e) => `${e.attempt}:${e.outcome}:${e.status}`)).toEqual(["1:retry:503", "2:retry:503", "3:delivered:200"])
    expect(new Set(log.entries.map((e) => e.eventId)).size).toBe(1)
  })

  it("a final 4xx is not retried and leaves the cursor, so the next poll tries again", async () => {
    const statuses: number[] = []
    const inst = new Installation(memoryStore(), { envSecret: SECRET, allowLocal: true })
    inst.enable()
    inst.set("webhook_url", "https://site.test/hook")
    let answer = 400
    const log = memoryLog()
    const svc = new SiteSync({
      blog: FIXTURE_BLOG, installation: inst, log, fetch: fixtureBlogFetch(), backoffMs: [0, 0, 0],
      send: async (req) => {
        const ok = await verifyWebhookSignature({ payload: req.body, header: req.headers["x-seomeow-signature"], secret: SECRET })
        expect(ok.ok).toBe(true)
        expect(req.headers["idempotency-key"]).toBe(req.headers["x-seomeow-event-id"])
        statuses.push(answer)
        return { status: answer, headers: {}, body: answer === 200 ? JSON.stringify({ url: "https://site.test/p" }) : "bad" }
      },
    })
    const r = await svc.sync({ limit: 1 })
    expect(r.failed).toEqual([{ slug: "12-third-post", error: "HTTP 400: bad" }])
    expect(statuses).toEqual([400])
    expect(inst.cursor()).toEqual({})
    answer = 200
    const r2 = await svc.sync({ limit: 1 })
    expect(r2.created).toEqual(["12-third-post"])
    expect(inst.cursor()["12-third-post"]!.siteUrl).toBe("https://site.test/p")
  })

  it("network errors are retried up to the limit, then reported", async () => {
    const inst = new Installation(memoryStore(), { envSecret: SECRET })
    inst.enable()
    inst.set("webhook_url", "https://site.test/hook")
    const log = memoryLog()
    const svc = new SiteSync({ blog: FIXTURE_BLOG, installation: inst, log, fetch: fixtureBlogFetch(), backoffMs: [0, 0], send: async () => { throw new Error("ECONNREFUSED") } })
    const r = await svc.sync({ limit: 1 })
    expect(r.failed[0]!.error).toBe("ECONNREFUSED")
    expect(log.entries.map((e) => e.outcome)).toEqual(["retry", "failed"])
  })

  it("no webhook_url, pull deliveries, a blog API error", async () => {
    const inst = new Installation(memoryStore(), { envSecret: SECRET })
    inst.enable()
    await expect(service(inst).svc.sync()).rejects.toBeInstanceOf(ConfigError)
    inst.set("delivery", "api_pull")
    const calls: string[] = []
    const r = await service(inst, 1, calls).svc.sync()
    expect(r.skipped).toContain("nothing is sent")
    expect(calls).toEqual([])
    inst.set("delivery", "webhook")
    inst.set("webhook_url", "https://site.test/hook")
    const paywall = (async () => new Response(JSON.stringify({ title: "Payment Required", status: 402 }), { status: 402 })) as unknown as typeof fetch
    const svc = new SiteSync({ blog: FIXTURE_BLOG, installation: inst, log: memoryLog(), fetch: paywall })
    await expect(svc.sync()).rejects.toThrow(BlogError)
    await expect(svc.sync()).rejects.toThrow(/402/)
  })

  it("no secret: refused with a clear message", async () => {
    const inst = new Installation(memoryStore({ enabled: true, settings: { webhook_url: "https://site.test/hook" }, cursor: {} }))
    await expect(service(inst).svc.sync()).rejects.toThrow(/no signing secret/)
  })
})

describe("SSRF guard", () => {
  it("refuses private, loopback, link-local, metadata and ULA addresses; loopback only with allowLocal", async () => {
    for (const a of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "192.168.1.1", "172.16.0.1", "100.64.0.1", "::1", "fc00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0"]) {
      expect(isPrivateAddress(a), a).toBe(true)
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false)
    const lookup = (address: string) => async () => [{ address, family: address.includes(":") ? 6 : 4 }]
    await expect(resolveSafe(new URL("https://evil.test/"), { lookup: lookup("169.254.169.254") })).rejects.toBeInstanceOf(AddressError)
    await expect(resolveSafe(new URL("http://site.test/"), { lookup: lookup("93.184.216.34") })).rejects.toThrow(/https only/)
    await expect(resolveSafe(new URL("http://127.0.0.1:1/"))).rejects.toThrow(/https only/)
    await expect(resolveSafe(new URL("http://127.0.0.1:1/"), { allowLocal: true })).resolves.toMatchObject({ address: "127.0.0.1" })
    await expect(resolveSafe(new URL("https://site.test/"), { lookup: lookup("93.184.216.34") })).resolves.toMatchObject({ address: "93.184.216.34" })
    // A delivery to a private address fails at once, without retries.
    const event = { id: "evt_x", type: "post.changed", schema_version: 1, created_at: "", channel_id: "", data: { action: "created", publish_mode: "publish", blog_url: "", slug: "s", post_id: "p" } } as PostChangedEvent
    const log = memoryLog()
    const res = await deliver(event, { target: "https://internal.test/hook", secret: SECRET, lookup: lookup("10.1.2.3"), backoffMs: [0, 0, 0], log: (e) => log.append(e) })
    expect(res.ok).toBe(false)
    expect(log.entries).toHaveLength(1)
  })
})

describe("receivers verify the signature", () => {
  it("node receiver: bad signature, stale timestamp and missing header -> 401", async () => {
    const body = JSON.stringify({ id: "evt_1", type: "post.changed", data: { action: "created", slug: "x", publish_mode: "publish" } })
    const now = Math.floor(Date.now() / 1000)
    expect(verifySignature(body, await signWebhookPayload(body, SECRET, now), SECRET, now)).toEqual({ ok: true })
    expect(verifySignature(body, await signWebhookPayload(body, "other", now), SECRET, now)).toEqual({ ok: false, reason: "signature_mismatch" })
    expect(verifySignature(body, await signWebhookPayload(body, SECRET, now - 600), SECRET, now)).toEqual({ ok: false, reason: "timestamp_out_of_tolerance" })
    expect(verifySignature(body, undefined, SECRET)).toEqual({ ok: false, reason: "missing_header" })
    await receiver()
    const res = await fetch(`${base}/seomeow`, { method: "POST", body, headers: { "x-seomeow-signature": await signWebhookPayload(body, "other") } })
    expect(res.status).toBe(401)
    const bad = await fetch(`${base}/seomeow`, { method: "POST", body, headers: { "x-seomeow-signature": await signWebhookPayload(body, SECRET) } })
    expect(bad.status).toBe(400) // signed, but no post in a created event
  })

  it("Next.js route: saves the post, answers duplicate on the same id, 401 on a bad signature", async () => {
    process.env.SEOMEOW_SITE_SYNC_SECRET = SECRET
    process.env.SEOMEOW_CONTENT_DIR = join(dir, "next")
    process.env.SITE_URL = "https://site.test"
    const event = { id: "evt_n", type: "post.changed", data: { action: "created", publish_mode: "publish", slug: "10-first-post", post: { slug: "10-first-post", title: "First post" } } }
    const body = JSON.stringify(event)
    const req = async (secret: string) => new Request("https://site.test/api/seomeow", { method: "POST", body, headers: { "x-seomeow-signature": await signWebhookPayload(body, secret) } })
    const ok = await nextPost(await req(SECRET))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ url: "https://site.test/blog/10-first-post" })
    expect(JSON.parse(readFileSync(join(dir, "next", "10-first-post.json"), "utf8")).post.title).toBe("First post")
    expect(await (await nextPost(await req(SECRET))).json()).toMatchObject({ duplicate: true })
    expect((await nextPost(await req("other"))).status).toBe(401)
  })

  it("Express handler: raw body verified, save called once per event id", async () => {
    const saved: unknown[] = []
    const handler = seomeowWebhook({ secret: SECRET, save: async (d: unknown) => (saved.push(d), "https://site.test/blog/x") })
    const call = async (secret: string) => {
      const body = Buffer.from(JSON.stringify({ id: "evt_e", type: "post.changed", data: { action: "created", slug: "x" } }))
      const header = await signWebhookPayload(body, secret)
      let status = 0
      let json: unknown
      const res = { status: (s: number) => ((status = s), res), json: (j: unknown) => ((json = j), res) }
      await handler({ body, get: () => header }, res)
      return { status, json }
    }
    expect(await call("other")).toMatchObject({ status: 401 })
    expect(await call(SECRET)).toEqual({ status: 200, json: { url: "https://site.test/blog/x" } })
    expect(await call(SECRET)).toMatchObject({ status: 200, json: { duplicate: true } })
    expect(saved).toHaveLength(1)
  })
})

describe("HTML from the content tree", () => {
  it("escapes text, drops unsafe links, makes image URLs absolute", () => {
    const html = contentToHtml(
      { type: "Root", content: [{ type: "Image", url: "/cdn/m/1/p.jpg" }, { type: "Paragraph", content: [{ type: "Text", text: "a <b> & c" }, { type: "TextLink", url: "javascript:alert(1)", content: [{ type: "Text", text: "x" }] }, { type: "Underline", content: [{ type: "Text", text: "u" }] }] }] },
      "https://blog.seomeow.com",
    )
    expect(html).toContain('<img src="https://blog.seomeow.com/cdn/m/1/p.jpg"')
    expect(html).toContain("a &lt;b&gt; &amp; c")
    expect(html).not.toContain("javascript:")
    expect(html).toContain("<u>u</u>")
    expect(safeHref("data:text/html,x", "https://b.test")).toBeNull()
  })
})

describe("domain check and indexing plan", () => {
  it("DNS TXT and meta tag: pass, wrong code, missing record, redirect to another host", async () => {
    const txt = (records: string[][]) => async () => records
    expect((await checkOwnership("example.com", "abc", "dns_txt", { resolveTxt: txt([["seomeow-site-verification=abc"]]) })).ok).toBe(true)
    expect((await checkOwnership("example.com", "abc", "dns_txt", { resolveTxt: txt([["seomeow-site-verification=zzz"]]) })).ok).toBe(false)
    const missing = await checkOwnership("example.com", "abc", "dns_txt", { resolveTxt: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }) } })
    expect(missing.error).toBe("no TXT record at _seomeow-verify.example.com")
    const page = (body: string, status = 200, headers: Record<string, string> = {}) => async () => ({ status, headers, body })
    expect((await checkOwnership("example.com", "abc", "meta_tag", { get: page('<head><meta content="abc" name="seomeow-site-verification"></head>') })).ok).toBe(true)
    expect((await checkOwnership("example.com", "abc", "meta_tag", { get: page("<head></head>") })).ok).toBe(false)
    expect((await checkOwnership("example.com", "abc", "meta_tag", { get: page("", 301, { location: "https://other.test/" }) })).error).toContain("another host")
    expect(metaTokens(`<meta name='seomeow-site-verification' content='q1'><meta name="x" content="q2">`)).toEqual(["q1"])
  })

  it("canonical_to_site applies only after the check and only to pages that answer 200; a failed re-check withdraws it", async () => {
    const inst = new Installation(memoryStore(), { envSecret: SECRET })
    inst.set("site_url", "https://example.com")
    inst.set("seomeow_indexing", "canonical_to_site")
    inst.record("10-first-post", { postId: "p10", lastModifiedAt: "", hash: "h", eventId: "e", deliveredAt: "", siteUrl: "https://example.com/blog/10/" })
    inst.record("11-second-post", { postId: "p11", lastModifiedAt: "", hash: "h", eventId: "e", deliveredAt: "", siteUrl: "https://example.com/blog/11/" })
    const get = async (u: string) => ({ status: u.endsWith("/10/") ? 200 : 404, headers: {}, body: "" })
    expect((await indexingPlan(inst, FIXTURE_BLOG, { get })).posts.map((p) => p.effective)).toEqual(["keep", "keep"])
    const token = (await import("../src/verify.js")).tokenFor(inst).token
    const v = await verifyInstallation(inst, "dns_txt", { resolveTxt: async () => [[`seomeow-site-verification=${token}`]] })
    expect(v.ok).toBe(true)
    const plan = await indexingPlan(inst, FIXTURE_BLOG, { get })
    expect(plan.posts.map((p) => `${p.slug}:${p.effective}`)).toEqual(["10-first-post:canonical_to_site", "11-second-post:keep"])
    expect(plan.posts[0]!.blog_output).toContain('<link rel="canonical" href="https://example.com/blog/10/">')
    expect(plan.posts[1]!.reason).toContain("404")
    await verifyInstallation(inst, "dns_txt", { resolveTxt: async () => [] })
    expect((await indexingPlan(inst, FIXTURE_BLOG, { get })).posts.map((p) => p.effective)).toEqual(["keep", "keep"])
  })
})

describe("CLI", () => {
  it("status, enable, set, secret fingerprint, offline sync to a local receiver, deliveries, disable", async () => {
    await receiver()
    const env = { SEOMEOW_SITE_SYNC_STATE: join(dir, "s.json"), SEOMEOW_SITE_SYNC_LOG: join(dir, "l.jsonl"), SEOMEOW_SITE_SYNC_SECRET: SECRET, SEOMEOW_SITE_SYNC_ALLOW_LOCAL: "1" }
    const out: string[] = []
    const run = (...a: string[]) => main(a, env, (s) => out.push(s))
    expect(await run("status")).toBe(0)
    expect(JSON.parse(out.pop()!)).toMatchObject({ enabled: false, secret: fingerprint(SECRET) })
    expect(await run("enable")).toBe(0)
    expect(await run("set", "webhook_url", `${base}/seomeow`)).toBe(0)
    expect(await run("secret")).toBe(0)
    expect(out.pop()).not.toContain(SECRET)
    expect(await run("sync", "--source", "fixture")).toBe(0)
    expect(out.pop()).toContain("created 3")
    expect(await run("deliveries")).toBe(0)
    expect(out.slice(-3).every((l) => l.includes("delivered"))).toBe(true)
    expect(await run("sync", "--source", "fixture", "--blog", "x")).toBe(1)
    expect(await run("disable")).toBe(0)
    expect(await run("sync", "--source", "fixture")).toBe(3)
  })
})

describe("unsafe slugs: never a path on the site", () => {
  const BAD = [".", "..", "../x", "a/b", "a..b", "-x", "_x", ".hidden", "", "x".repeat(201), "a\\b", "a b"]
  const GOOD = ["10-first-post", "a", "Post_2.v2", "x".repeat(200)]

  it("the shared rule: plain file names only", () => {
    for (const s of BAD) expect(isSafeSlug(s), JSON.stringify(s)).toBe(false)
    for (const s of GOOD) expect(isSafeSlug(s), s).toBe(true)
    expect(isSafeSlug(undefined)).toBe(false)
    expect(isSafeSlug(42)).toBe(false)
  })

  it("node receiver: signed unpublished with '.' or '..' is refused and deletes nothing", async () => {
    await receiver()
    const site = join(dir, "site")
    mkdirSync(join(site, "blog", "10-first-post"), { recursive: true })
    writeFileSync(join(site, "index.html"), '<meta name="seomeow-site-verification" content="t">')
    writeFileSync(join(site, "blog", "10-first-post", "index.html"), "post")
    for (const slug of BAD) {
      const body = JSON.stringify({ id: `evt_bad_${slug.length}_${Math.random()}`, type: "post.changed", data: { action: "unpublished", slug } })
      const res = await fetch(`${base}/seomeow`, { method: "POST", body, headers: { "x-seomeow-signature": await signWebhookPayload(body, SECRET) } })
      expect(res.status, JSON.stringify(slug)).toBe(400)
    }
    // A signed `created` with post.slug ".." is refused too.
    const body = JSON.stringify({ id: "evt_bad_created", type: "post.changed", data: { action: "created", publish_mode: "publish", slug: "..", post: { slug: ".." } } })
    expect((await fetch(`${base}/seomeow`, { method: "POST", body, headers: { "x-seomeow-signature": await signWebhookPayload(body, SECRET) } })).status).toBe(400)
    expect(existsSync(join(site, "index.html"))).toBe(true)
    expect(existsSync(join(site, "blog", "10-first-post", "index.html"))).toBe(true)
    // The file helpers refuse on their own, for code that calls them directly.
    expect(() => removePost(site, ".")).toThrow(/unsafe slug/)
    expect(() => removePost(site, "..")).toThrow(/unsafe slug/)
    expect(() => savePost(site, { publish_mode: "publish", post: { slug: ".." } }, "http://site.test")).toThrow(/unsafe slug/)
    expect(existsSync(join(site, "index.html"))).toBe(true)
  })

  it("Next.js route and Express handler refuse '.' and '..' with 400", async () => {
    process.env.SEOMEOW_SITE_SYNC_SECRET = SECRET
    process.env.SEOMEOW_CONTENT_DIR = join(dir, "next")
    const saved: unknown[] = []
    const handler = seomeowWebhook({ secret: SECRET, save: async (d: unknown) => (saved.push(d), null) })
    for (const slug of [".", "..", "../etc"]) {
      const body = JSON.stringify({ id: `evt_${slug}`, type: "post.changed", data: { action: "unpublished", publish_mode: "publish", slug } })
      const header = await signWebhookPayload(body, SECRET)
      const next = await nextPost(new Request("https://site.test/api/seomeow", { method: "POST", body, headers: { "x-seomeow-signature": header } }))
      expect(next.status, slug).toBe(400)
      let status = 0
      const res = { status: (s: number) => ((status = s), res), json: () => res }
      await handler({ body: Buffer.from(body), get: () => header }, res)
      expect(status, slug).toBe(400)
    }
    expect(saved).toEqual([])
  })

  it("the service never sends an unsafe slug from the blog API, or a post that answers with another slug", async () => {
    await receiver()
    const base1 = fixtureBlogFetch()
    const evil = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      const res = await base1(input)
      if (url.pathname === "/api/v1/posts") {
        const page = (await res.json()) as { posts: Record<string, unknown>[] }
        const first = page.posts[0]!
        return Response.json({ ...page, posts: [{ ...first, id: "p_dot", slug: ".." }, { ...first, id: "p_dot2", slug: "." }, ...page.posts] })
      }
      if (url.pathname === "/api/v1/posts/11-second-post") {
        const post = (await res.json()) as Record<string, unknown>
        return Response.json({ ...post, slug: ".." })
      }
      return res
    }) as typeof fetch
    const inst = installation()
    const sent: PostChangedEvent[] = []
    const svc = new SiteSync({ blog: FIXTURE_BLOG, installation: inst, log: memoryLog(), fetch: evil, backoffMs: [0, 0, 0], onEvent: (e) => sent.push(e) })
    const r = await svc.sync({ limit: 50 })
    expect(r.failed.map((f) => f.slug).sort()).toEqual([".", "..", "11-second-post"])
    expect(r.failed.find((f) => f.slug === "..")!.error).toMatch(/unsafe slug/)
    expect(r.failed.find((f) => f.slug === "11-second-post")!.error).toMatch(/expected "11-second-post"/)
    expect(sent.map((e) => e.data.slug).sort()).toEqual(["10-first-post", "12-third-post"])
    expect(Object.keys(inst.cursor()).sort()).toEqual(["10-first-post", "12-third-post"])
    expect(existsSync(join(dir, "site", "blog", "10-first-post", "index.html"))).toBe(true)
  })

  it("--full: an unsafe slug in the delivered list is reported, not sent as unpublished", async () => {
    await receiver()
    const store = memoryStore({ enabled: true, settings: { webhook_url: `${base}/seomeow` }, cursor: { "..": { postId: "p", channelId: "c", lastModifiedAt: "x", hash: "h", eventId: "e", deliveredAt: "x" } } })
    const inst = new Installation(store, { envSecret: SECRET, allowLocal: true })
    const sent: PostChangedEvent[] = []
    const svc = new SiteSync({ blog: FIXTURE_BLOG, installation: inst, log: memoryLog(), fetch: fixtureBlogFetch(), backoffMs: [0, 0, 0], onEvent: (e) => sent.push(e) })
    const r = await svc.sync({ full: true })
    expect(r.failed).toEqual([{ slug: "..", error: expect.stringMatching(/unsafe slug/) }])
    expect(r.unpublished).toEqual([])
    expect(r.created).toHaveLength(3)
  })
})

describe("clear messages", () => {
  it("a stored http://127.0.0.1 webhook_url without SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 is named, not 'not set'", async () => {
    const stored = { enabled: true, settings: { webhook_url: "http://127.0.0.1:8790/seomeow" }, cursor: {} }
    expect(ignoredSettings(stored.settings, false).webhook_url).toMatch(/stored but ignored.*SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1/)
    expect(ignoredSettings(stored.settings, true)).toEqual({})
    const inst = new Installation(memoryStore(stored), { envSecret: SECRET })
    await expect(service(inst).svc.sync()).rejects.toThrow(/webhook_url "http:\/\/127\.0\.0\.1:8790\/seomeow" is stored but ignored/)
    await expect(service(inst).svc.sync()).rejects.not.toThrow(/is not set/)
    // The CLI says the same and shows it in status.
    const state = join(dir, "s.json")
    fileStore(state).write(stored)
    const out: string[] = []
    const env = { SEOMEOW_SITE_SYNC_STATE: state, SEOMEOW_SITE_SYNC_LOG: join(dir, "l.jsonl"), SEOMEOW_SITE_SYNC_SECRET: SECRET }
    expect(await main(["status"], env, (s) => out.push(s))).toBe(0)
    expect(JSON.parse(out.pop()!).ignored_settings.webhook_url).toMatch(/stored but ignored/)
    expect(await main(["sync", "--source", "fixture"], env, (s) => out.push(s))).toBe(1)
    expect(out.join("\n")).toMatch(/stored but ignored/)
    expect(out.join("\n")).not.toMatch(/is not set/)
  })

  it("watch --interval below 30 s says it uses 30 s; not a number says it uses 300 s", () => {
    const out: string[] = []
    expect(watchInterval("5", (s) => out.push(s))).toBe(30)
    expect(out.pop()).toMatch(/--interval 5 is below the minimum of 30 s.*using 30 s/)
    expect(watchInterval("abc", (s) => out.push(s))).toBe(300)
    expect(out.pop()).toMatch(/not a number.*300 s/)
    expect(watchInterval("600", (s) => out.push(s))).toBe(600)
    expect(out).toEqual([])
  })
})

describe("review findings (independent pass, 01.12.2026)", () => {
  it("SSRF guard: old site-local, 6to4, hex IPv4-mapped and discard IPv6 ranges are refused", () => {
    for (const a of ["fec0::1", "2002:a00:1::1", "::ffff:a00:1", "100::1"]) expect(isPrivateAddress(a), a).toBe(true)
    expect(isPrivateAddress("2a00:1450:4001:80b::200e")).toBe(false)
    expect(isPrivateAddress("::ffff:5db8:d822")).toBe(false) // 93.184.216.34
    expect(isPrivateAddress("::ffff:7f00:1")).toBe(true) // 127.0.0.1
  })

  it("the blog fetch: https and public addresses only, no redirects", async () => {
    const seen: RequestInit[] = []
    const base = (async (_i: RequestInfo | URL, init?: RequestInit) => (seen.push(init ?? {}), new Response("{}"))) as typeof fetch
    const lookup = (address: string) => async () => [{ address, family: address.includes(":") ? 6 : 4 }]
    await expect(guardedFetch(base)("http://127.0.0.1:8080/api/v1/posts")).rejects.toThrow(/blog address refused.*https only/)
    await expect(guardedFetch(base, { lookup: lookup("10.0.0.5") })("https://evil.test/api/v1/posts")).rejects.toThrow(/private or reserved/)
    expect((await guardedFetch(base, { lookup: lookup("93.184.216.34") })("https://blog.test/api/v1/posts")).status).toBe(200)
    expect(seen).toEqual([{ redirect: "error" }])
    expect((await guardedFetch(base, { allowLocal: true })("http://127.0.0.1:8080/api/v1/posts")).status).toBe(200)
  })

  it("Next.js route: a body over 5 MB is refused with 413 before the signature is checked", async () => {
    process.env.SEOMEOW_SITE_SYNC_SECRET = SECRET
    const big = "x".repeat(5 * 1024 * 1024 + 1)
    const res = await nextPost(new Request("https://site.test/api/seomeow", { method: "POST", body: big }))
    expect(res.status).toBe(413)
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close() } })
    const res2 = await nextPost(new Request("https://site.test/api/seomeow", { method: "POST", body: stream, duplex: "half" } as RequestInit))
    expect(res2.status).toBe(413)
  })

  it("Express handler keeps at most 1000 event ids", async () => {
    const seen = new Map<string, string | null>()
    const handler = seomeowWebhook({ secret: SECRET, save: async () => null, seen })
    for (let i = 0; i < 1005; i++) {
      const body = Buffer.from(JSON.stringify({ id: `evt_${i}`, type: "post.changed", data: { action: "unpublished", slug: "x" } }))
      const header = await signWebhookPayload(body, SECRET)
      const res = { status: () => res, json: () => res }
      await handler({ body, get: () => header }, res)
    }
    expect(seen.size).toBe(1000)
    expect(seen.has("evt_0")).toBe(false)
    expect(seen.has("evt_1004")).toBe(true)
  })

  it("node receiver: a signed post without required fields gets 400 and the receiver keeps running", async () => {
    await receiver()
    const send = async (post: unknown) => {
      const body = JSON.stringify({ id: `evt_shape_${Math.random()}`, type: "post.changed", data: { action: "created", publish_mode: "publish", slug: "x1", post } })
      return fetch(`${base}/seomeow`, { method: "POST", body, headers: { "x-seomeow-signature": await signWebhookPayload(body, SECRET) } })
    }
    expect((await send({ slug: "x1", html: "<p>a</p>", tags: [] })).status).toBe(400) // no created_at
    expect((await send({ slug: "x1", html: 1, created_at: "2026-12-01T00:00:00Z", tags: [] })).status).toBe(400)
    expect((await send({ slug: "x1", html: "<p>a</p>", created_at: "2026-12-01T00:00:00Z", tags: ["t"], title: "T", description: "", seomeow_url: "https://b.test/x1", site_url: null })).status).toBe(200)
    expect(existsSync(join(dir, "site", "blog", "x1", "index.html"))).toBe(true)
  })
})
