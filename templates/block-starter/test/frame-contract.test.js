import assert from "node:assert/strict"
import { test } from "node:test"
import {
  FORBIDDEN_SANDBOX_TOKENS,
  FRAME_ALLOW,
  FRAME_SANDBOX,
  MAX_HEIGHT,
  RESIZE_MESSAGE,
  RESIZE_SCRIPT,
  SLOTS,
  acceptResize,
  blockQuery,
  clampHeight,
  frameAttributes,
  isSafeSandbox,
} from "../src/lib/frame-contract.js"

test("frame sandbox keeps scripts away from the page origin", () => {
  const tokens = FRAME_SANDBOX.split(" ")
  assert.ok(tokens.includes("allow-scripts"))
  for (const bad of FORBIDDEN_SANDBOX_TOKENS) assert.ok(!tokens.includes(bad), `${bad} must not be in the sandbox`)
  assert.ok(!tokens.includes("allow-same-origin"))
  assert.ok(!tokens.some((t) => t.startsWith("allow-top-navigation")))
  assert.ok(!tokens.includes("allow-modals"))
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
  const frame = { window: frameWindow, slot }
  const event = (over = {}) => ({ source: frameWindow, origin: "null", data: { type: RESIZE_MESSAGE, height: 240 }, ...over })
  return { frame, event, frameWindow }
}

test("acceptResize: a valid message from this frame's opaque origin", () => {
  const { frame, event } = setup()
  assert.equal(acceptResize(event(), frame), 240)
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
  const { frame, event } = setup()
  for (const data of [null, "seomeow:resize", [], { type: "other", height: 10 }, { type: RESIZE_MESSAGE }, { type: RESIZE_MESSAGE, height: "10" }, { type: RESIZE_MESSAGE, height: 10, navigate: "https://evil.example" }]) {
    assert.equal(acceptResize(event({ data }), frame), null, JSON.stringify(data))
  }
})

test("acceptResize: clamps to the slot limit", () => {
  const { frame, event } = setup("site-header")
  assert.equal(acceptResize(event({ data: { type: RESIZE_MESSAGE, height: 5000 } }), frame), 120)
  const big = setup("post-bottom")
  assert.equal(acceptResize(big.event({ data: { type: RESIZE_MESSAGE, height: 5000 } }), big.frame), 1200)
})

test("frameAttributes carry the fixed sandbox, empty allow and no referrer", () => {
  const attrs = frameAttributes({ src: "https://blocks.example/block/x", title: "X", slot: "site-header", minHeight: 400 })
  assert.equal(attrs.sandbox, FRAME_SANDBOX)
  assert.equal(attrs.allow, "")
  assert.equal(attrs.referrerpolicy, "no-referrer")
  assert.equal(attrs["data-min-height"], "120")
})

test("blockQuery passes only channel, post, slot, lang and theme", () => {
  const q = new URLSearchParams(blockQuery({ channel: "c", post: "p", slot: "post-bottom", lang: "xx", theme: "neon", token: "secret" }))
  assert.deepEqual([...q.keys()].sort(), ["channel", "lang", "post", "slot"])
  assert.equal(q.get("lang"), "ru")
})

test("the resize script posts only the height", () => {
  assert.match(RESIZE_SCRIPT, /parent\.postMessage\(\{type:"seomeow:resize",height:h\},"\*"\)/)
  assert.doesNotMatch(RESIZE_SCRIPT, /localStorage|cookie|top\.location|parent\.location/)
})
