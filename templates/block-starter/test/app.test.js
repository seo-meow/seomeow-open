import assert from "node:assert/strict"
import { test } from "node:test"
import { originalRequest } from "../api/handler.js"
import { demoFixtures } from "../fixtures/demo.js"
import { DEV_ERROR_MESSAGE, MAX_FORM_BYTES, NOT_CONFIGURED_MESSAGE, createApp } from "../src/app.js"
import { BLOCKS } from "../src/blocks/index.js"
import { validateLead } from "../src/blocks/lead-form.js"
import { defineBlock } from "../src/lib/block.js"
import { isSafeSandbox } from "../src/lib/frame-contract.js"
import { blockCsp, frameAncestors, jsonHeaders } from "../src/lib/headers.js"
import { html } from "../src/lib/html.js"
import { memoryLeadStore } from "../src/lib/stores.js"
import worker from "../src/worker.js"

const POST = "6-kak-kanal-nakhodyat-ii-assistenty"
const app = (over = {}) => createApp({ fixtures: demoFixtures(), env: { SEOMEOW_CHANNEL: "demo" }, ...over })
const get = (a, path) => a.handle(new Request(`https://blocks.example${path}`))
const form = (a, path, body, headers = {}) =>
  a.handle(new Request(`https://blocks.example${path}`, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", ...headers } }))

function csp(res) {
  return Object.fromEntries(
    (res.headers.get("content-security-policy") ?? "")
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .map(([k, ...v]) => [k, v.join(" ")]),
  )
}

test("every block renders in every slot it declares, with the strict CSP", async () => {
  const a = app()
  for (const block of BLOCKS) {
    for (const slot of block.slots) {
      const res = await get(a, `/block/${block.id}?channel=demo&post=${POST}&slot=${slot}`)
      assert.equal(res.status, 200, `${block.id} ${slot}`)
      const c = csp(res)
      assert.equal(c["default-src"], "'none'")
      assert.match(c["script-src"], /^'nonce-[A-Za-z0-9+/]+'$/)
      assert.match(c["style-src"], /^'nonce-[A-Za-z0-9+/]+'$/)
      assert.equal(c["frame-ancestors"], "https://*.seomeow.com")
      assert.equal(c["form-action"], "'self'")
      assert.equal(c["base-uri"], "'none'")
      assert.ok(isSafeSandbox(c.sandbox), c.sandbox)
      assert.equal(res.headers.get("x-content-type-options"), "nosniff")
      assert.equal(res.headers.get("referrer-policy"), "no-referrer")
      const body = await res.text()
      const nonce = c["script-src"].slice(7, -1)
      // Case-insensitive, like the HTML parser: <SCRIPT> without the nonce must fail too.
      for (const tag of body.match(/<script\b[^>]*>/gi) ?? []) assert.ok(tag.includes(`nonce="${nonce}"`), tag)
      assert.doesNotMatch(body, /\son[a-z]+=/i)
    }
  }
})

test("a new nonce on every response", async () => {
  const a = app()
  const one = csp(await get(a, "/block/subscribe?channel=demo"))["script-src"]
  const two = csp(await get(a, "/block/subscribe?channel=demo"))["script-src"]
  assert.notEqual(one, two)
})

test("blockCsp never has unsafe-inline or unsafe-eval; frame-ancestors drops bad entries", () => {
  const value = blockCsp({ nonce: "abc", ancestors: frameAncestors({ extra: ["https://blog.example.com", "https://x.com; script-src *", "'unsafe-inline'"] }) })
  assert.doesNotMatch(value, /unsafe-inline|unsafe-eval/)
  assert.match(value, /frame-ancestors https:\/\/\*\.seomeow\.com https:\/\/blog\.example\.com;/)
  assert.doesNotMatch(value, /script-src \*/)
})

test("dev frame-ancestors cover localhost and StackBlitz, production does not", () => {
  assert.ok(frameAncestors({ dev: true }).includes("http://localhost:*"))
  assert.ok(!frameAncestors().some((s) => s.includes("localhost") || s.includes("stackblitz")))
})

test("JSON responses are nosniff and never framed", async () => {
  const res = await get(app(), "/api/blocks")
  assert.equal(res.headers.get("x-content-type-options"), "nosniff")
  assert.match(res.headers.get("content-security-policy"), /frame-ancestors 'none'/)
  const body = await res.json()
  assert.deepEqual(body.blocks.map((b) => b.id), ["subscribe", "related", "lead-form"])
  assert.equal(jsonHeaders().constructor, Object)
})

test("values from the API are escaped in block HTML", async () => {
  const fixtures = demoFixtures()
  fixtures.set("/channel", { ...fixtures.get("/channel"), name: '<script>alert(1)</script>"', tgLink: "javascript:alert(1)", image: "javascript:alert(2)" })
  const res = await get(app({ fixtures }), "/block/subscribe?channel=demo&slot=post-bottom")
  const body = await res.text()
  assert.ok(!body.includes("<script>alert(1)"))
  assert.ok(body.includes("&lt;script&gt;alert(1)&lt;/script&gt;&quot;"))
  assert.ok(!body.includes("javascript:"))
})

test("related posts come from the shared tags, never the current post", async () => {
  const body = await (await get(app(), `/block/related?channel=demo&post=${POST}&slot=post-bottom`)).text()
  assert.match(body, /Похожие посты/)
  assert.equal((body.match(/class="rel-card"/g) ?? []).length, 3)
  assert.ok(!body.includes(`/post/${POST}"`))
})

test("unknown block, unknown slot, slot the block does not support", async () => {
  const a = app()
  assert.equal((await get(a, "/block/nope")).status, 404)
  assert.equal((await get(a, "/block/subscribe?slot=head")).status, 400)
  assert.equal((await get(a, "/block/related?slot=site-header")).status, 400)
})

test("a channel outside *.seomeow.com is refused; a deployed service answers only for its channel", async () => {
  assert.equal((await get(app(), "/block/subscribe?channel=https://evil.example/")).status, 400)
  assert.equal((await get(app(), "/block/subscribe?channel=http://169.254.169.254/")).status, 400)
  const scoped = app({ env: { SEOMEOW_CHANNEL: "demo" } })
  assert.equal((await get(scoped, "/block/subscribe?channel=demo")).status, 200)
  assert.equal((await get(scoped, "/block/subscribe?channel=other_channel")).status, 403)
})

test("a failing block gives an empty document in production and the reason in dev", async () => {
  const broken = defineBlock({ id: "broken", load: async () => { throw new Error("boom") }, render: () => html`x` })
  const prod = await get(app({ blocks: [broken] }), "/block/broken?channel=demo")
  assert.equal(prod.status, 502)
  assert.ok(!(await prod.text()).includes("boom"))
  const dev = await get(app({ blocks: [broken], dev: true }), "/block/broken?channel=demo")
  assert.match(await dev.text(), /boom/)
})

test("RFC 0002 block contract: GET /block?slot=", async () => {
  const res = await get(app(), "/block?slot=post-bottom&channel=demo")
  assert.deepEqual(await res.json(), { mode: "frame", min_height: 96, frame_url: "https://blocks.example/block/subscribe" })
  const chosen = await get(app({ env: { SEOMEOW_CHANNEL: "demo", SEOMEOW_BLOCK: "related" } }), "/block?slot=post-bottom&channel=demo")
  assert.equal((await chosen.json()).frame_url, "https://blocks.example/block/related")
  assert.equal((await get(app(), "/block?slot=head")).status, 400)
})

test("manifest at /.well-known lists the blocks as draft comments", async () => {
  const res = await get(app({ env: { SEOMEOW_EXTENSION_ID: "my-blocks" } }), "/.well-known/seomeow-extension.yaml")
  const text = await res.text()
  assert.match(text, /^id: my-blocks$/m)
  assert.match(text, /^kind: widget$/m)
  assert.match(text, /^# {3}- \{ id: lead-form/m)
  assert.equal(res.headers.get("x-content-type-options"), "nosniff")
})

test("lead form: validation, honeypot, consent, store", async () => {
  const store = memoryLeadStore()
  const a = app({ store })
  const path = `/block/lead-form?channel=demo&post=${POST}&slot=post-bottom`
  const bad = await form(a, path, "name=&contact=nope&message=")
  assert.equal(bad.status, 400)
  const badBody = await bad.text()
  assert.match(badBody, /aria-invalid="true"/)
  assert.equal(store.items.length, 0)
  const noConsent = await form(a, path, "name=Anna&contact=%40anna_test")
  assert.match(await noConsent.text(), /согласие/)
  const spam = await form(a, path, "name=Bot&contact=%40bot_user&consent=yes&website=x")
  assert.equal(spam.status, 200)
  assert.equal(store.items.length, 0)
  const ok = await form(a, path, "name=Anna&contact=anna%40example.com&message=hi&consent=yes")
  assert.equal(ok.status, 200)
  assert.match(await ok.text(), /Заявка отправлена/)
  assert.equal(store.items.length, 1)
  assert.equal(store.items[0].channel, "https://demo.seomeow.com")
  assert.equal(store.items[0].post, POST)
})

test("lead form without a store keeps nothing and says so", async () => {
  const res = await form(app(), "/block/lead-form?channel=demo", "name=Anna&contact=%40anna_test&consent=yes")
  assert.match(await res.text(), /не настроено/)
})

test("lead form: size limit, content type, rate limit", async () => {
  const a = app({ store: memoryLeadStore() })
  const big = await form(a, "/block/lead-form?channel=demo", `name=${"x".repeat(MAX_FORM_BYTES + 10)}`)
  assert.equal(big.status, 413)
  const json = await a.handle(new Request("https://blocks.example/block/lead-form?channel=demo", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }))
  assert.equal(json.status, 415)
  const statuses = []
  for (let i = 0; i < 7; i++) statuses.push((await form(a, "/block/lead-form?channel=demo", "name=A&contact=%40anna_test&consent=yes", { "x-real-ip": "203.0.113.9" })).status)
  assert.deepEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200])
  assert.equal(statuses[6], 400)
  assert.equal((await form(a, "/block/subscribe?channel=demo", "a=1")).status, 405)
})

test("validateLead accepts @usernames and emails only", () => {
  const v = (contact) => validateLead(new URLSearchParams({ name: "A", contact, consent: "yes" })).errors.contact
  assert.equal(v("@anna_test"), undefined)
  assert.equal(v("anna@example.com"), undefined)
  assert.equal(v("<script>"), true)
  assert.equal(v("ab"), true)
})

test("defineBlock refuses the head slot and bad ids", () => {
  assert.throws(() => defineBlock({ id: "x", slots: ["head"], render: () => "" }))
  assert.throws(() => defineBlock({ id: "Bad Id", render: () => "" }))
  assert.throws(() => defineBlock({ id: "x" }))
})

test("Vercel: the rewrite's ?__path= becomes the path again", async () => {
  const r = originalRequest(new Request("https://x.vercel.app/api/handler?__path=block/subscribe&channel=demo"))
  const u = new URL(r.url)
  assert.equal(u.pathname, "/block/subscribe")
  assert.equal(u.searchParams.get("channel"), "demo")
  assert.equal(u.searchParams.has("__path"), false)
  const post = originalRequest(new Request("https://x.vercel.app/api/handler?__path=block/lead-form", { method: "POST", body: "a=1", headers: { "content-type": "application/x-www-form-urlencoded" } }))
  assert.equal(await post.text(), "a=1")
})

test("Cloudflare: the Worker answers health and uses the KV store when bound", async () => {
  const res = await worker.fetch(new Request("https://w.example/health"), { SEOMEOW_CHANNEL: "demo" })
  assert.deepEqual(await res.json(), { ok: true })
  const puts = []
  const env = { SEOMEOW_CHANNEL: "demo", LEADS: { put: async (k, v, o) => puts.push({ k, v, o }) } }
  // Network-free: the lead form never calls the API for a submit with errors, and a valid one only renders the "ok" card.
  const ok = await worker.fetch(new Request("https://w.example/block/lead-form?channel=demo", { method: "POST", body: "name=A&contact=%40anna_test&consent=yes", headers: { "content-type": "application/x-www-form-urlencoded" } }), env)
  assert.equal(ok.status, 200)
  assert.equal(puts.length, 1)
  assert.match(puts[0].k, /^lead:demo\.seomeow\.com:/)
  assert.equal(puts[0].o.expirationTtl, 90 * 24 * 3600)
})

test("a deployed service without SEOMEOW_CHANNEL serves no channel: 503 with a hint, health still up", async () => {
  for (const env of [{}, { SEOMEOW_CHANNEL: "" }, { SEOMEOW_CHANNEL: " , " }]) {
    const a = createApp({ fixtures: demoFixtures(), env })
    for (const path of ["/block/subscribe?channel=demo", "/block/subscribe", "/block?slot=post-bottom&channel=demo", "/"]) {
      const res = await get(a, path)
      assert.equal(res.status, 503, `${JSON.stringify(env)} ${path}`)
      assert.equal(await res.text(), NOT_CONFIGURED_MESSAGE)
    }
    const post = await form(a, "/block/lead-form?channel=demo", "name=a")
    assert.equal(post.status, 503)
    assert.equal((await get(a, "/health")).status, 200)
  }
  // The shipped wrangler.jsonc carries no one's channel.
  const { readFileSync } = await import("node:fs")
  const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
  assert.match(wrangler, /"SEOMEOW_CHANNEL":\s*""/)
})

test("SEOMEOW_CHANNEL=* is an explicit choice to answer any *.seomeow.com channel, still no other hosts", async () => {
  const a = app({ env: { SEOMEOW_CHANNEL: "*" } })
  assert.equal((await get(a, "/block/subscribe?channel=demo")).status, 200)
  assert.equal((await get(a, "/block/subscribe?channel=https://evil.example")).status, 400)
  // dev keeps answering any channel without configuration
  assert.equal((await get(createApp({ fixtures: demoFixtures(), env: {}, dev: true }), "/block/subscribe?channel=demo")).status, 200)
})

test("an unexpected error answers 500 without the stack, in dev too; the stack goes to the terminal", async () => {
  const secret = "/home/dev/secret-project/src/blocks/explodes.js"
  const explodes = defineBlock({
    id: "explodes",
    submit: async () => {
      throw new Error(`cannot open ${secret}`)
    },
    render: () => html`x`,
  })
  const logged = []
  const original = console.error
  console.error = (...args) => logged.push(args)
  try {
    for (const dev of [false, true]) {
      const res = await form(app({ blocks: [explodes], dev }), "/block/explodes?channel=demo", "email=a%40b.c")
      assert.equal(res.status, 500)
      const body = await res.text()
      assert.equal(body, dev ? DEV_ERROR_MESSAGE : "internal error")
      assert.ok(!body.includes(secret) && !/\bat\s.+:\d+:\d+/.test(body), body)
    }
  } finally {
    console.error = original
  }
  assert.equal(logged.length, 1, "dev logs the error once, production stays quiet")
  assert.match(String(logged[0][0]?.stack), /cannot open/)
})

test("the test helper finds script tags whatever their case", () => {
  const tags = '<SCRIPT nonce="a">x</SCRIPT><script>y</script><Script\tsrc="z">'.match(/<script\b[^>]*>/gi)
  assert.deepEqual(tags, ['<SCRIPT nonce="a">', "<script>", '<Script\tsrc="z">'])
})
