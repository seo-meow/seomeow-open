import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { parse } from "../bin/seomeow.js"
import { renderContent } from "../dev/content.js"
import { DEFAULT_LAYOUT, parseLayout } from "../dev/preview.js"
import { PREVIEW_CSP, fileLeadStore, startDev } from "../dev/serve.js"
import { BLOCKS } from "../src/blocks/index.js"
import { FRAME_SANDBOX, MAX_FRAMES_PER_PAGE } from "../src/lib/frame-contract.js"

test("default layout: the three example blocks, within the frame limit", () => {
  const { layout, warnings } = parseLayout(new URLSearchParams(), BLOCKS)
  assert.deepEqual(layout, { ...DEFAULT_LAYOUT })
  assert.deepEqual(warnings, [])
})

test("layout from the query: unknown ids and wrong slots dropped, frame limit enforced", () => {
  const q = new URLSearchParams("layout=1&site-header=subscribe,related&post-bottom=related,lead-form,subscribe,nope&site-footer=subscribe")
  const { layout, warnings } = parseLayout(q, BLOCKS)
  assert.deepEqual(layout["site-header"], ["subscribe"])
  const total = Object.values(layout).flat().length
  assert.equal(total, MAX_FRAMES_PER_PAGE)
  assert.deepEqual(warnings, ["limit"])
  assert.deepEqual(parseLayout(new URLSearchParams("layout=1"), BLOCKS).layout["post-bottom"], [])
})

test("post content renders escaped, with safe links only", () => {
  const out = renderContent(
    {
      type: "Block",
      content: [
        { type: "Paragraph", content: [{ type: "Text", text: "<img src=x onerror=alert(1)>" }] },
        { type: "TextLink", url: "javascript:alert(1)", content: [{ type: "Text", text: "bad" }] },
        { type: "TextLink", url: "https://example.com/", content: [{ type: "Text", text: "good" }] },
        { type: "Image", url: "/cdn/m/1/p.jpg" },
        { type: "Image", url: "javascript:alert(1)" },
        { type: "Script", text: "<script>alert(1)</script>" },
      ],
    },
    "https://a.seomeow.com",
  )
  assert.ok(!out.includes("<img src=x"))
  assert.ok(!out.includes("javascript:"))
  assert.ok(!out.includes("<script"))
  assert.match(out, /<a href="https:\/\/example\.com\/" rel="nofollow noopener" target="_blank">good<\/a>/)
  assert.match(out, /<img src="https:\/\/a\.seomeow\.com\/cdn\/m\/1\/p\.jpg"/)
})

test("CLI: seomeow dev flags", () => {
  assert.deepEqual(parse([]), { command: "dev", help: false, channel: undefined, post: undefined, fixtures: false, port: 4300 })
  assert.equal(parse(["dev", "--fixtures", "--port", "5000"]).port, 5000)
  assert.equal(parse(["dev", "--channel", "durov"]).channel, "durov")
  assert.throws(() => parse(["dev", "--port", "80"]))
  assert.throws(() => parse(["dev", "--nope"]))
})

test("preview CSP: own scripts only, frames only from dev origins, noindex", () => {
  assert.match(PREVIEW_CSP, /script-src 'self'/)
  assert.doesNotMatch(PREVIEW_CSP, /unsafe-inline|unsafe-eval/)
  assert.match(PREVIEW_CSP, /frame-src http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/)
})

test("dev server offline: preview page and block service on two origins", async () => {
  const dir = mkdtempSync(join(tmpdir(), "seomeow-dev-"))
  const port = 47000 + Math.floor(Math.random() * 1500) * 2
  const dev = await startDev({ fixtures: true, quiet: true, port, projectDir: undefined })
  try {
    const page = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(page.status, 200)
    assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow")
    assert.equal(page.headers.get("content-security-policy"), PREVIEW_CSP)
    const html = await page.text()
    assert.match(html, /Песочница разработчика\. Это не сайт канала/)
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/)
    assert.match(html, /Демо-канал SeoMeow/)
    const frames = html.match(/<iframe [^>]+>/g) ?? []
    assert.equal(frames.length, 3)
    for (const f of frames) {
      assert.ok(f.includes(`sandbox="${FRAME_SANDBOX}"`), f)
      assert.ok(f.includes('allow=""') && f.includes('referrerpolicy="no-referrer"'), f)
      assert.ok(!/\ssrc=/.test(f), "src is set by host.js to the block origin")
    }
    assert.match(html, new RegExp(`data-block-port="${port + 1}"`))
    const block = await fetch(`http://127.0.0.1:${port + 1}/block/subscribe?channel=demo&slot=site-header`)
    assert.equal(block.status, 200)
    assert.match(block.headers.get("content-security-policy"), /frame-ancestors http:\/\/localhost:\*/)
    assert.match(await block.text(), /1\s284/)
    const host = await fetch(`http://127.0.0.1:${port}/__dev/frame-contract.js`)
    assert.match(await host.text(), /export function acceptResize/)
  } finally {
    await dev.close()
    dev.closeAll()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("dev lead store writes JSON lines under .data/", async () => {
  const dir = mkdtempSync(join(tmpdir(), "seomeow-leads-"))
  const store = fileLeadStore(dir)
  await store.add({ name: "A" })
  await store.add({ name: "B" })
  assert.deepEqual(store.list().map((l) => l.name), ["A", "B"])
  assert.match(store.file, /\.data[\\/]leads\.jsonl$/)
  rmSync(dir, { recursive: true, force: true })
})

test("frame mode: allow-same-origin only on a StackBlitz port preview, never locally or on the same origin", async () => {
  const { blockOrigin, devFrameSandbox, isWebContainerHost } = await import("../dev/frame-mode.js")
  const wc = { protocol: "https:", hostname: "abc--4300--8eb9962f.local-credentialless.webcontainer-api.io" }
  wc.host = wc.hostname
  assert.equal(isWebContainerHost(wc.hostname, 4300), true)
  assert.equal(isWebContainerHost("abc--4300--x.webcontainer.io", 4300), true)
  for (const h of ["localhost", "127.0.0.1", "abc--4300--x.webcontainer.io.evil.example", "abc--4300--x.seomeow.com", "abc--4301--x.webcontainer.io"]) {
    assert.equal(isWebContainerHost(h, 4300), false, h)
  }
  const frameOrigin = blockOrigin(wc, 4300, 4301)
  assert.equal(frameOrigin, "https://abc--4301--8eb9962f.local-credentialless.webcontainer-api.io")
  assert.equal(devFrameSandbox({ base: FRAME_SANDBOX, pageLocation: wc, hostPort: 4300, blockOrigin: frameOrigin }), `${FRAME_SANDBOX} allow-same-origin`)
  // the same origin as the page: never
  assert.equal(devFrameSandbox({ base: FRAME_SANDBOX, pageLocation: wc, hostPort: 4300, blockOrigin: "https://abc--4300--8eb9962f.local-credentialless.webcontainer-api.io" }), FRAME_SANDBOX)
  // locally: the blog contract unchanged
  const local = { protocol: "http:", hostname: "localhost", host: "localhost:4300" }
  assert.equal(blockOrigin(local, 4300, 4301), "http://127.0.0.1:4301")
  assert.equal(devFrameSandbox({ base: FRAME_SANDBOX, pageLocation: local, hostPort: 4300, blockOrigin: "http://127.0.0.1:4301" }), FRAME_SANDBOX)
  assert.throws(() => devFrameSandbox({ base: `${FRAME_SANDBOX} allow-same-origin`, pageLocation: local, hostPort: 4300, blockOrigin: "x" }))
})

test("frame mode: the block document stays opaque by its own CSP sandbox, whatever the frame element says", async () => {
  const { createApp } = await import("../src/app.js")
  const { demoFixtures } = await import("../fixtures/demo.js")
  const app = createApp({ fixtures: demoFixtures(), env: {}, dev: true })
  for (const block of BLOCKS) {
    const res = await app.handle(new Request(`https://abc--4301--x.webcontainer-api.io/block/${block.id}?channel=demo&slot=${block.slots[0]}`))
    const sandbox = (res.headers.get("content-security-policy") ?? "").split(";").map((d) => d.trim()).find((d) => d.startsWith("sandbox"))
    assert.ok(sandbox, block.id)
    assert.ok(!/allow-same-origin|allow-top-navigation|allow-modals/.test(sandbox), sandbox)
  }
})

test("withRetry: one more try on a timeout or a dropped connection, none on a refusal", async () => {
  const { withRetry } = await import("../dev/serve.js")
  const { SafeFetchError } = await import("../src/lib/safe-fetch.js")
  let calls = 0
  assert.equal(await withRetry(async () => (++calls === 1 ? Promise.reject(new SafeFetchError("timed out after 5000 ms", "timeout")) : "ok")), "ok")
  assert.equal(calls, 2)
  calls = 0
  await assert.rejects(withRetry(async () => { calls++; throw new SafeFetchError("timed out", "timeout") }), /timed out/)
  assert.equal(calls, 2)
  calls = 0
  await assert.rejects(withRetry(async () => { calls++; throw new SafeFetchError("host x is not on the allowlist") }), /allowlist/)
  assert.equal(calls, 1)
})

test("preview: a custom domain from SEOMEOW_ALLOWED_HOSTS loads in the preview like in the block service", async () => {
  const port = 47000 + Math.floor(Math.random() * 1500) * 2
  const seen = []
  const fakeFetch = async (url) => {
    seen.push(String(url))
    const path = new URL(url).pathname
    const body = path.endsWith("/channel") ? { name: "Custom Blog", subscribers: 7 } : path.endsWith("/posts") ? { posts: [{ slug: "p1", title: "Post one" }] } : { slug: "p1", title: "Post one", content: [], tags: [] }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
  }
  const before = process.env.SEOMEOW_ALLOWED_HOSTS
  process.env.SEOMEOW_ALLOWED_HOSTS = "blog.example.org"
  const dev = await startDev({ quiet: true, port, fetch: fakeFetch, channel: "https://blog.example.org" })
  try {
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text()
    assert.doesNotMatch(html, /Не удалось загрузить блог/)
    assert.match(html, /Custom Blog/)
    assert.ok(seen.some((u) => u.startsWith("https://blog.example.org/api/v1/channel")), seen.join(" "))
    const block = await fetch(`http://127.0.0.1:${port + 1}/block/subscribe?channel=https://blog.example.org&slot=site-header`)
    assert.equal(block.status, 200)
  } finally {
    if (before === undefined) delete process.env.SEOMEOW_ALLOWED_HOSTS
    else process.env.SEOMEOW_ALLOWED_HOSTS = before
    await dev.close()
    dev.closeAll()
  }
})

test("preview: a failed load shows the reason and a retry link to the same address", async () => {
  const { renderPreview } = await import("../dev/preview.js")
  const html = renderPreview({ channel: null, channelInput: "x", origin: "https://x.seomeow.com", posts: [], post: null, postSlug: null, layout: {}, blocks: BLOCKS, lang: "ru", outline: false, fixtures: false, warnings: [], error: "timed out after 5000 ms", hostPort: 1, blockPort: 2, query: {}, retryHref: "/?channel=x&post=a%22b" })
  assert.match(html, /Не удалось загрузить блог: timed out after 5000 ms <a class="retry" href="\/\?channel=x&amp;post=a%22b">Повторить<\/a>/)
})
