/**
 * Runs on the dev preview page (the "blog" origin). Sets each block frame's src to the block
 * origin, applies the resize protocol with the same checks the blog uses, and reloads the frames
 * when the dev server restarts after a save. It never sends anything into a frame.
 */
import { acceptResize, clampHeight, isSafeSandbox } from "/__dev/frame-contract.js"

const root = document.documentElement
const hostPort = root.dataset.hostPort
const blockPort = root.dataset.blockPort

/** The block origin: another port (another origin) of the same dev server. */
export function blockOrigin(loc = location) {
  const { protocol, hostname } = loc
  // StackBlitz / WebContainers: every port has its own host name with --<port>-- in it.
  if (hostname.includes(`--${hostPort}--`)) return `${protocol}//${hostname.replace(`--${hostPort}--`, `--${blockPort}--`)}`
  // Locally the other loopback name makes the frame cross-site, not only cross-origin.
  const other = hostname === "localhost" ? "127.0.0.1" : hostname === "127.0.0.1" ? "localhost" : hostname
  return `${protocol}//${other.includes(":") ? `[${other}]` : other}:${blockPort}`
}

const frames = [...document.querySelectorAll("iframe[data-block-path]")]
const origin = blockOrigin()

function load(frame, bust) {
  if (!isSafeSandbox(frame.getAttribute("sandbox") ?? "")) {
    frame.replaceWith(Object.assign(document.createElement("p"), { textContent: "unsafe sandbox flags: frame not loaded" }))
    return
  }
  const url = new URL(frame.dataset.blockPath, origin)
  if (bust) url.searchParams.set("_v", String(bust))
  frame.src = url.toString()
}

for (const frame of frames) {
  frame.style.height = `${clampHeight(frame.dataset.slot, Number(frame.dataset.minHeight)) ?? 0}px`
  load(frame)
}

addEventListener("message", (event) => {
  for (const frame of frames) {
    const height = acceptResize(event, { window: frame.contentWindow, slot: frame.dataset.slot })
    if (height !== null) {
      frame.style.height = `${height}px`
      return
    }
  }
})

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
