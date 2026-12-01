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
