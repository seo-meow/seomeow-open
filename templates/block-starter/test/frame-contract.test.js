import assert from "node:assert/strict"
import { test } from "node:test"
import {
  FORBIDDEN_SANDBOX_TOKENS,
  FRAME_ALLOW,
  FRAME_SANDBOX,
  MAX_HEIGHT,
  RESIZE_MESSAGE,
  SLOTS,
  acceptResize,
  blockQuery,
  clampHeight,
  frameAttributes,
  isFrameNonce,
  isSafeSandbox,
  makeFrameNonce,
  resizeScript,
  scriptString,
} from "../src/lib/frame-contract.js"

test("frame sandbox keeps scripts away from the page origin", () => {
  const tokens = FRAME_SANDBOX.split(" ")
  assert.ok(tokens.includes("allow-scripts"))
  for (const bad of FORBIDDEN_SANDBOX_TOKENS) assert.ok(!tokens.includes(bad), `${bad} must not be in the sandbox`)
  assert.ok(!tokens.includes("allow-same-origin"))
  assert.ok(!tokens.some((t) => t.startsWith("allow-top-navigation")))
  assert.ok(!tokens.includes("allow-modals"))
  // A window the block opens stays sandboxed: no unsandboxed fake sign-in from a trusted blog
  assert.ok(!tokens.includes("allow-popups-to-escape-sandbox"))
  assert.equal(FRAME_SANDBOX, "allow-scripts allow-forms allow-popups")
  assert.equal(FRAME_ALLOW, "")
})

test("isSafeSandbox refuses any forbidden or unknown flag", () => {
  assert.equal(isSafeSandbox(FRAME_SANDBOX), true)
  assert.equal(isSafeSandbox("allow-scripts"), true)
  assert.equal(isSafeSandbox(`${FRAME_SANDBOX} allow-same-origin`), false)
  assert.equal(isSafeSandbox("allow-scripts allow-top-navigation-by-user-activation"), false)
  assert.equal(isSafeSandbox("allow-scripts ALLOW-SAME-ORIGIN"), false)
  assert.equal(isSafeSandbox("allow-scripts allow-modals"), false)
  assert.equal(isSafeSandbox("allow-scripts allow-something-new"), false)
  assert.equal(isSafeSandbox(undefined), false)
})

test("head is never a slot and the header slot is capped at 120 px", () => {
  assert.ok(!("head" in SLOTS))
  assert.equal(SLOTS["site-header"].max, 120)
})

test("clampHeight bounds heights per slot and rejects non-numbers", () => {
  assert.equal(clampHeight("post-bottom", 300), 300)
  assert.equal(clampHeight("post-bottom", -5), 0)
  assert.equal(clampHeight("post-bottom", 99999), MAX_HEIGHT)
  assert.equal(clampHeight("site-header", 500), 120)
  assert.equal(clampHeight("post-bottom", 10.6), 11)
  assert.equal(clampHeight("post-bottom", Number.NaN), null)
  assert.equal(clampHeight("post-bottom", Number.POSITIVE_INFINITY), null)
  assert.equal(clampHeight("post-bottom", "300"), null)
  assert.equal(clampHeight("unknown-slot", 5000), MAX_HEIGHT)
})

function setup(slot = "post-bottom") {
  const frameWindow = {}
  const nonce = makeFrameNonce()
  const frame = { window: frameWindow, slot, nonce }
  const event = (over = {}) => ({ source: frameWindow, origin: "null", data: { type: RESIZE_MESSAGE, height: 240, nonce }, ...over })
  return { frame, event, frameWindow, nonce }
}

test("frame nonces: random, url-safe, 22 characters", () => {
  const a = makeFrameNonce()
  const b = makeFrameNonce()
  assert.notEqual(a, b)
  assert.match(a, /^[A-Za-z0-9_-]{22}$/)
  assert.ok(isFrameNonce(a))
  for (const bad of ["", "short", "x".repeat(65), "has space in it 123", "quote'quote'quote'", undefined, 42]) assert.equal(isFrameNonce(bad), false, String(bad))
})

test("acceptResize: a valid message from this frame's opaque origin with its nonce", () => {
  const { frame, event } = setup()
  assert.equal(acceptResize(event(), frame), 240)
})

test("acceptResize: source and nonce must both match this frame", () => {
  const { frame, event, frameWindow } = setup()
  const other = setup()
  // Right window, wrong or missing nonce.
  assert.equal(acceptResize(event({ data: { type: RESIZE_MESSAGE, height: 240, nonce: other.nonce } }), frame), null)
  assert.equal(acceptResize(event({ data: { type: RESIZE_MESSAGE, height: 240 } }), frame), null)
  // Right nonce, another frame's window (a frame that learned the nonce cannot speak for another frame).
  assert.equal(acceptResize(event({ source: other.frameWindow }), frame), null)
  // A frame without a valid nonce of its own never gets a resize.
  assert.equal(acceptResize(event(), { window: frameWindow, slot: "post-bottom", nonce: "" }), null)
  assert.equal(acceptResize(event(), { window: frameWindow, slot: "post-bottom" }), null)
})

test("acceptResize: drops messages from another window", () => {
  const { frame, event } = setup()
  assert.equal(acceptResize(event({ source: {} }), frame), null)
  assert.equal(acceptResize(event({ source: null }), frame), null)
})

test("acceptResize: drops messages with a real origin (sandbox not in effect)", () => {
  const { frame, event } = setup()
  assert.equal(acceptResize(event({ origin: "http://localhost:4300" }), frame), null)
  assert.equal(acceptResize(event({ origin: "https://alexandr-palchikov.seomeow.com" }), frame), null)
  assert.equal(acceptResize(event({ origin: "" }), frame), null)
})

test("acceptResize: drops wrong shapes and extra fields", () => {
  const { frame, event, nonce } = setup()
  for (const data of [null, "seomeow:resize", [], { type: "other", height: 10, nonce }, { type: RESIZE_MESSAGE, nonce }, { type: RESIZE_MESSAGE, height: "10", nonce }, { type: RESIZE_MESSAGE, height: 10, nonce, navigate: "https://evil.example" }]) {
    assert.equal(acceptResize(event({ data }), frame), null, JSON.stringify(data))
  }
})

test("acceptResize: clamps to the slot limit", () => {
  const { frame, event, nonce } = setup("site-header")
  assert.equal(acceptResize(event({ data: { type: RESIZE_MESSAGE, height: 5000, nonce } }), frame), 120)
  assert.equal(acceptResize(event({ data: { type: RESIZE_MESSAGE, height: -40, nonce } }), frame), 0)
  const big = setup("post-bottom")
  assert.equal(acceptResize(big.event({ data: { type: RESIZE_MESSAGE, height: 5000, nonce: big.nonce } }), big.frame), 1200)
  assert.equal(acceptResize(big.event({ data: { type: RESIZE_MESSAGE, height: Number.POSITIVE_INFINITY, nonce: big.nonce } }), big.frame), null)
})

test("frameAttributes carry the fixed sandbox, empty allow and no referrer", () => {
  const nonce = makeFrameNonce()
  const attrs = frameAttributes({ src: "https://blocks.example/block/x", title: "X", slot: "site-header", minHeight: 400, nonce })
  assert.equal(attrs.sandbox, FRAME_SANDBOX)
  assert.equal(attrs["data-frame-nonce"], nonce)
  assert.equal(attrs.allow, "")
  assert.equal(attrs.referrerpolicy, "no-referrer")
  assert.equal(attrs["data-min-height"], "120")
})

test("blockQuery passes only channel, post, slot, lang, theme and the frame nonce", () => {
  const q = new URLSearchParams(blockQuery({ channel: "c", post: "p", slot: "post-bottom", lang: "xx", theme: "neon", token: "secret" }))
  assert.deepEqual([...q.keys()].sort(), ["channel", "lang", "post", "slot"])
  assert.equal(q.get("lang"), "ru")
  const nonce = makeFrameNonce()
  assert.equal(new URLSearchParams(blockQuery({ slot: "sidebar", nonce })).get("frame"), nonce)
  assert.equal(new URLSearchParams(blockQuery({ slot: "sidebar", nonce: "bad nonce" })).has("frame"), false)
})

test("the resize script posts only the height and the frame nonce", () => {
  const nonce = makeFrameNonce()
  const script = resizeScript(nonce)
  assert.ok(script.includes(`var n=${JSON.stringify(nonce)}`))
  assert.match(script, /parent\.postMessage\(\{type:"seomeow:resize",height:h,nonce:n\},"\*"\)/)
  assert.doesNotMatch(script, /localStorage|cookie|top\.location|parent\.location|parent\.document/)
  // Opened directly, without a nonce, the document reports nothing.
  assert.equal(resizeScript(""), "")
  assert.equal(resizeScript("</script><script>alert(1)//"), "")
})

test("scriptString: a value can never close the inline script", () => {
  assert.equal(scriptString("abc"), '"abc"')
  assert.equal(scriptString("</script><b>&"), '"\\u003c/script\\u003e\\u003cb\\u003e\\u0026"')
  assert.equal(eval(scriptString("a\u2028b</script>")), "a\u2028b</script>")
})
