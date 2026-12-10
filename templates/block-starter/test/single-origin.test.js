import assert from "node:assert/strict"
import { test } from "node:test"
import { demoFixtures } from "../fixtures/demo.js"
import { PREVIEW_CSP, previewCsp, startDev } from "../dev/serve.js"
import { createApp } from "../src/app.js"
import { FRAME_SANDBOX, makeFrameNonce } from "../src/lib/frame-contract.js"
import { MAX_RELAY_BYTES, SUBMIT_MESSAGE, acceptSubmit, detectSingleOrigin, metaCsp, submitRelayScript, toSrcdoc } from "../src/lib/single-origin.js"

test("single-origin mode: flag, env and WebContainers turn it on, locally it stays off", () => {
  assert.equal(detectSingleOrigin({}), false)
  assert.equal(detectSingleOrigin({ flag: true }), true)
  assert.equal(detectSingleOrigin({ env: { SEOMEOW_DEV_SINGLE_ORIGIN: "1" } }), true)
  assert.equal(detectSingleOrigin({ versions: { webcontainer: "1.0.0" } }), true)
  assert.equal(detectSingleOrigin({ env: { SEOMEOW_DEV_SINGLE_ORIGIN: "0" }, versions: { webcontainer: "1.0.0" } }), false)
  assert.equal(detectSingleOrigin({ versions: { node: "22.0.0" } }), false)
})

function relaySetup() {
  const frameWindow = {}
  const nonce = makeFrameNonce()
  const frame = { window: frameWindow, nonce }
  const event = (over = {}) => ({ source: frameWindow, origin: "null", data: { type: SUBMIT_MESSAGE, body: "name=A&consent=yes", nonce }, ...over })
  return { frame, event, nonce, frameWindow }
}

test("acceptSubmit: only this frame's window, opaque origin, its nonce, exact shape", () => {
  const { frame, event, nonce } = relaySetup()
  const other = relaySetup()
  assert.equal(acceptSubmit(event(), frame), "name=A&consent=yes")
  assert.equal(acceptSubmit(event({ source: other.frameWindow }), frame), null)
  assert.equal(acceptSubmit(event({ source: null }), frame), null)
  assert.equal(acceptSubmit(event({ origin: "http://localhost:4300" }), frame), null)
  assert.equal(acceptSubmit(event({ data: { type: SUBMIT_MESSAGE, body: "x=1", nonce: other.nonce } }), frame), null)
  assert.equal(acceptSubmit(event({ data: { type: SUBMIT_MESSAGE, body: "x=1" } }), frame), null)
  assert.equal(acceptSubmit(event({ data: { type: SUBMIT_MESSAGE, body: "x=1", nonce, url: "https://evil.example/" } }), frame), null)
  assert.equal(acceptSubmit(event({ data: { type: SUBMIT_MESSAGE, body: { x: 1 }, nonce } }), frame), null)
  assert.equal(acceptSubmit(event({ data: { type: SUBMIT_MESSAGE, body: "x".repeat(MAX_RELAY_BYTES + 1), nonce } }), frame), null)
  assert.equal(acceptSubmit(event({ data: { type: "seomeow:resize", height: 10, nonce } }), frame), null)
  assert.equal(acceptSubmit(event(), { window: frame.window, nonce: "" }), null)
})

test("the relay script posts only the form body and the frame nonce", () => {
  const nonce = makeFrameNonce()
  const script = submitRelayScript(nonce)
  assert.match(script, /parent\.postMessage\(\{type:"seomeow:submit",body:b,nonce:n\},"\*"\)/)
  assert.match(script, /e\.preventDefault\(\)/)
  assert.doesNotMatch(script, /localStorage|cookie|top\.location|parent\.location|parent\.document/)
  assert.equal(submitRelayScript("nope"), "")
})

test("srcdoc document: the block CSP goes in as the first <meta>, minus header-only directives", () => {
  const csp = "default-src 'none'; script-src 'nonce-abc'; frame-ancestors http://localhost:*; sandbox allow-scripts allow-forms"
  assert.equal(metaCsp(csp), "default-src 'none'; script-src 'nonce-abc'")
  const doc = toSrcdoc("<!doctype html>\n<html><head>\n<meta charset=\"utf-8\"><style>x</style></head><body>b</body></html>", csp)
  assert.match(doc, /<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-abc'">\n<meta charset/)
  assert.ok(doc.indexOf("Content-Security-Policy") < doc.indexOf("<style>"))
  assert.match(toSrcdoc("plain text", ""), /content="default-src 'none'"/)
})

test("preview CSP in single-origin mode: no framed URLs, only this page's frame nonces", () => {
  const a = makeFrameNonce()
  const b = makeFrameNonce()
  const csp = previewCsp({ singleOrigin: true, nonces: [a, b] })
  assert.match(csp, /frame-src 'none'/)
  assert.ok(csp.includes(`script-src 'self' 'nonce-${a}' 'nonce-${b}'`))
  assert.ok(csp.includes(`style-src 'self' 'nonce-${a}' 'nonce-${b}'`))
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|allow-same-origin/)
  // Two-origin mode does not allow any nonce on the page.
  assert.equal(previewCsp({ nonces: [a] }), PREVIEW_CSP)
  assert.doesNotMatch(PREVIEW_CSP, /nonce-/)
})

test("app: the frame nonce becomes the CSP nonce only in the dev srcdoc mode", async () => {
  const nonce = makeFrameNonce()
  const path = `https://b.example/block/subscribe?channel=demo&slot=site-header&frame=${nonce}`
  const prod = await createApp({ fixtures: demoFixtures(), env: { SEOMEOW_CHANNEL: "*" }, srcdoc: true }).handle(new Request(path))
  assert.doesNotMatch(prod.headers.get("content-security-policy"), new RegExp(`nonce-${nonce}`))
  const prodBody = await prod.text()
  assert.ok(prodBody.includes(`var n=${JSON.stringify(nonce)}`), "the resize message carries the frame nonce in every mode")
  assert.doesNotMatch(prodBody, /seomeow:submit/)
  const dev = await createApp({ fixtures: demoFixtures(), env: {}, dev: true, srcdoc: true }).handle(new Request(path))
  assert.match(dev.headers.get("content-security-policy"), new RegExp(`script-src 'nonce-${nonce}'`))
  const body = await dev.text()
  assert.ok(body.includes(`<script nonce="${nonce}">`))
  assert.match(body, /seomeow:submit/)
})

test("dev server in single-origin mode: one port, srcdoc-ready blocks, same sandbox, form relay", async () => {
  const port = 45000 + Math.floor(Math.random() * 1500) * 2
  const dev = await startDev({ fixtures: true, quiet: true, port, singleOrigin: true })
  try {
    assert.equal(dev.singleOrigin, true)
    // No block service on the next port.
    await assert.rejects(fetch(`http://127.0.0.1:${port + 1}/health`))
    const page = await fetch(`http://127.0.0.1:${port}/`)
    const csp = page.headers.get("content-security-policy")
    const html = await page.text()
    assert.match(html, /data-single-origin="1"/)
    const frames = html.match(/<iframe [^>]+>/g) ?? []
    assert.equal(frames.length, 3)
    const nonces = []
    for (const f of frames) {
      assert.ok(f.includes(`sandbox="${FRAME_SANDBOX}"`), f)
      assert.ok(!/allow-same-origin/.test(f), f)
      assert.ok(!/\ssrc(doc)?=/.test(f), "host.js fills srcdoc")
      const nonce = f.match(/data-frame-nonce="([^"]+)"/)?.[1] ?? ""
      assert.ok(f.includes(`frame=${nonce}`), "the frame address carries its nonce")
      nonces.push(nonce)
    }
    assert.equal(new Set(nonces).size, 3, "a nonce per frame")
    for (const n of nonces) assert.ok(csp.includes(`'nonce-${n}'`), "the page CSP allows each frame nonce")
    assert.match(csp, /frame-src 'none'/)
    // Block document for srcdoc: the CSP meta first, scripts with the frame nonce.
    const n = nonces[0]
    const block = await fetch(`http://127.0.0.1:${port}/__blocks/block/subscribe?channel=demo&slot=site-header&lang=ru&frame=${n}`)
    assert.equal(block.status, 200)
    assert.match(block.headers.get("content-security-policy"), /sandbox allow-scripts/, "opened directly it is still sandboxed")
    const doc = await block.text()
    assert.match(doc, /<head>\n<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;|<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'/)
    assert.doesNotMatch(doc.match(/<meta http-equiv[^>]+>/)[0], /frame-ancestors|sandbox/)
    for (const tag of doc.match(/<(script|style)[^>]*>/gi) ?? []) assert.ok(tag.includes(`nonce="${n}"`), tag)
    assert.match(doc, /1\s284/)
    // Form relay target: the same block address, a POST with an urlencoded body.
    const bad = await fetch(`http://127.0.0.1:${port}/__blocks/block/lead-form?channel=demo&slot=post-bottom&frame=${n}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "name=&contact=x",
    })
    assert.equal(bad.status, 400)
    assert.match(await bad.text(), /aria-invalid="true"/)
    // Errors come back as a document too, never as a navigation.
    const missing = await fetch(`http://127.0.0.1:${port}/__blocks/block/nope`)
    assert.equal(missing.status, 404)
    assert.match(await missing.text(), /<pre>unknown block<\/pre>/)
    const relayModule = await fetch(`http://127.0.0.1:${port}/__dev/single-origin.js`)
    assert.match(await relayModule.text(), /export function acceptSubmit/)
  } finally {
    await dev.close()
    dev.closeAll()
  }
})
