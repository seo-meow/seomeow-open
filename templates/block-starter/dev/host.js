/**
 * Runs on the dev preview page (the "blog" origin). Loads each block frame, applies the resize
 * protocol with the same checks the blog uses (frame window + frame nonce), and reloads the frames
 * when the dev server restarts after a save. It never sends anything into a frame.
 * Two modes, same sandbox:
 * - two origins (default locally): the frame src is the block origin, another port;
 * - single origin (StackBlitz, bolt.new, --single-origin): the page fetches the block document
 *   from /__blocks/ and sets it as srcdoc; form posts come back through the relay.
 */
import { acceptResize, clampHeight, isSafeSandbox } from "/__dev/frame-contract.js"
import { blockOrigin as originFor } from "/__dev/frame-mode.js"
import { BLOCKS_PREFIX, acceptSubmit } from "/__dev/single-origin.js"

const root = document.documentElement
const hostPort = root.dataset.hostPort
const blockPort = root.dataset.blockPort
const singleOrigin = root.dataset.singleOrigin === "1"

/** The block origin: another port (another origin) of the same dev server. */
export function blockOrigin(loc = location) {
  return originFor(loc, hostPort, blockPort)
}

const frames = [...document.querySelectorAll("iframe[data-block-path]")]
const origin = blockOrigin()

// The sandbox the server rendered, read once before any frame loads. The page never adds a flag
// to it: no allow-same-origin in either mode (in WebContainers the single-origin mode is used).
const baseSandbox = new Map(frames.map((f) => [f, f.hasAttribute("sandbox") ? (f.getAttribute("sandbox") ?? "") : null]))

function safe(frame) {
  const sandbox = baseSandbox.get(frame)
  // The frame must be sandboxed (attribute present) and only with the allowed flags.
  if (typeof sandbox === "string" && isSafeSandbox(sandbox) && !/allow-same-origin/i.test(sandbox) && frame.getAttribute("sandbox") === sandbox) return true
  frame.replaceWith(Object.assign(document.createElement("p"), { textContent: "unsafe sandbox flags: frame not loaded" }))
  return false
}

/** Single-origin mode: the block document goes into srcdoc, never as a URL. */
async function fill(frame, request) {
  try {
    const res = await request
    frame.srcdoc = await res.text()
  } catch (error) {
    frame.srcdoc = `<!doctype html><p>block service unreachable: ${String(error?.message ?? error).replace(/[<&]/g, "")}</p>`
  }
}

function blockUrl(frame, bust) {
  const url = new URL(BLOCKS_PREFIX + frame.dataset.blockPath, location.origin)
  if (bust) url.searchParams.set("_v", String(bust))
  return url
}

function load(frame, bust) {
  if (!safe(frame)) return
  if (singleOrigin) return fill(frame, fetch(blockUrl(frame, bust), { cache: "no-store", credentials: "omit" }))
  const url = new URL(frame.dataset.blockPath, origin)
  if (bust) url.searchParams.set("_v", String(bust))
  frame.src = url.toString()
}

/** Relay of a form post from a srcdoc frame: only to that frame's own block address. */
function relay(frame, body) {
  return fill(frame, fetch(blockUrl(frame), { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" }, cache: "no-store", credentials: "omit" }))
}

for (const frame of frames) {
  frame.style.height = `${clampHeight(frame.dataset.slot, Number(frame.dataset.minHeight)) ?? 0}px`
  load(frame)
}

addEventListener("message", (event) => {
  for (const frame of frames) {
    const ref = { window: frame.contentWindow, slot: frame.dataset.slot, nonce: frame.dataset.frameNonce }
    const height = acceptResize(event, ref)
    if (height !== null) {
      frame.style.height = `${height}px`
      return
    }
    if (singleOrigin) {
      const body = acceptSubmit(event, ref)
      if (body !== null) return void relay(frame, body)
    }
  }
})

// "Ask AI": copy a ready request; where the clipboard is blocked (some embedded previews), select it.
for (const button of document.querySelectorAll("button[data-copy]")) {
  button.addEventListener("click", async () => {
    const box = document.getElementById(button.dataset.copy)
    if (!(box instanceof HTMLTextAreaElement)) return
    const label = button.textContent
    try {
      await navigator.clipboard.writeText(box.value)
      button.textContent = button.dataset.done ?? label
    } catch {
      box.focus()
      box.select()
      button.textContent = button.dataset.selected ?? label
    }
    setTimeout(() => {
      button.textContent = label
    }, 1600)
  })
}

// Controls: any change re-opens the page with the new query.
const form = document.querySelector("form[data-autosubmit]")
form?.addEventListener("change", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.name === "channel") return
  form.requestSubmit()
})

// Hot reload: the dev server restarts on save; a new boot id reloads the frames, a new page id
// (the preview code itself changed) reloads the page.
const state = document.querySelector("[data-live-state]")
const live = document.querySelector("[data-live]")
let boot = null
let page = null
function connect() {
  const events = new EventSource("/__dev/events")
  events.addEventListener("hello", (event) => {
    const data = JSON.parse(event.data)
    live?.classList.remove("live-off")
    if (state) state.textContent = state.dataset.on ?? state.textContent
    if (page !== null && data.page !== page) return location.reload()
    if (boot !== null && data.boot !== boot) {
      const stamp = Date.now()
      frames.forEach((f) => load(f, stamp))
      live?.classList.add("live-flash")
      setTimeout(() => live?.classList.remove("live-flash"), 900)
    }
    boot = data.boot
    page = data.page
  })
  events.onerror = () => {
    live?.classList.add("live-off")
  }
}
if (state) state.dataset.on = state.textContent
if (typeof EventSource === "function") connect()
