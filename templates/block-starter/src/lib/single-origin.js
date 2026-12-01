/**
 * Single-origin mode of the dev sandbox, for StackBlitz, bolt.new and other WebContainers.
 *
 * Why: inside WebContainers every port is its own host name served through a service worker. A
 * frame from a second port is a third-party context there, and a browser that blocks third-party
 * storage blocks that service worker, so the frame shows an error page instead of the block. A
 * sandboxed frame without allow-same-origin is not served by a service worker either.
 *
 * What changes: the preview server itself serves the block service under /__blocks/, the page
 * fetches each block document and puts it into the frame as `srcdoc`. Nothing about the
 * isolation changes:
 * - the frame keeps the same sandbox flags, without allow-same-origin: an opaque origin, no
 *   access to the page DOM, storage or cookies;
 * - the block document keeps its CSP (as a <meta> tag, plus the page CSP a srcdoc inherits);
 * - messages count only from that frame's window with that frame's nonce.
 * A srcdoc frame cannot navigate to post a form, so a form post goes through the page: the frame
 * sends the urlencoded body, the page posts it to the frame's own block address only, and shows
 * the answer in the same frame. This relay exists only in the dev sandbox; a blog never runs it.
 *
 * The same file runs in Node (dev server, tests) and in the browser (dev/host.js).
 */
import { isFrameNonce, scriptString } from "./frame-contract.js"

export const SUBMIT_MESSAGE = "seomeow:submit"

/** Same cap as the block service form limit (MAX_FORM_BYTES in src/app.js). */
export const MAX_RELAY_BYTES = 8 * 1024

/** Path prefix of the block service on the preview server in single-origin mode. */
export const BLOCKS_PREFIX = "/__blocks"

/**
 * Turns single-origin mode on: --single-origin, SEOMEOW_DEV_SINGLE_ORIGIN=1 (set in .stackblitzrc),
 * or any WebContainer (process.versions.webcontainer). SEOMEOW_DEV_SINGLE_ORIGIN=0 forces two ports.
 */
export function detectSingleOrigin({ flag = false, env = {}, versions = {} } = {}) {
  if (flag) return true
  if (env.SEOMEOW_DEV_SINGLE_ORIGIN === "1") return true
  if (env.SEOMEOW_DEV_SINGLE_ORIGIN === "0") return false
  return Boolean(versions.webcontainer)
}

/**
 * Script a block document runs in single-origin mode: sends a form post to the page instead of
 * navigating. Skips forms whose own script already called preventDefault().
 */
export function submitRelayScript(nonce) {
  if (!isFrameNonce(nonce)) return ""
  return `(function(){var n=${scriptString(nonce)};document.addEventListener("submit",function(e){var f=e.target;if(e.defaultPrevented||!f||f.tagName!=="FORM")return;e.preventDefault();var d;try{d=new FormData(f,e.submitter||null)}catch(x){d=new FormData(f)}var b=new URLSearchParams(d).toString();parent.postMessage({type:${scriptString(SUBMIT_MESSAGE)},body:b,nonce:n},"*")})})();`
}

/**
 * Page side of the relay. `frame` is { window, nonce } of one frame. Returns the urlencoded body to
 * post to that frame's own block address, or null when the message must be ignored: only from
 * that frame's window, with an opaque origin, with that frame's nonce, exactly { type, body, nonce },
 * body a string up to MAX_RELAY_BYTES. The address is never taken from the message.
 */
export function acceptSubmit(event, frame) {
  if (!event || !frame || !frame.window) return null
  if (event.source !== frame.window) return null
  if (event.origin !== "null") return null
  if (!isFrameNonce(frame.nonce)) return null
  const data = event.data
  if (!data || typeof data !== "object" || Array.isArray(data)) return null
  if (data.type !== SUBMIT_MESSAGE || data.nonce !== frame.nonce) return null
  if (Object.keys(data).some((k) => k !== "type" && k !== "body" && k !== "nonce")) return null
  if (typeof data.body !== "string" || data.body.length > MAX_RELAY_BYTES) return null
  return data.body
}

/** Directives a <meta> CSP cannot carry (the browser ignores them there with a warning). */
const HEADER_ONLY = new Set(["frame-ancestors", "sandbox", "report-uri", "report-to"])

/** The block CSP header as a <meta> policy: the same directives minus the header-only ones. */
export function metaCsp(header) {
  return String(header ?? "")
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d && !HEADER_ONLY.has(d.split(/\s+/)[0].toLowerCase()))
    .join("; ")
}

function attr(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

/** Block document -> srcdoc document: the block CSP as the first element of <head>. */
export function toSrcdoc(html, cspHeader) {
  const policy = metaCsp(cspHeader)
  const meta = `<meta http-equiv="Content-Security-Policy" content="${attr(policy || "default-src 'none'")}">`
  const text = String(html ?? "")
  const at = text.search(/<head>/i)
  if (at === -1) return `<!doctype html><html><head>${meta}</head><body></body></html>`
  return `${text.slice(0, at + 6)}\n${meta}${text.slice(at + 6)}`
}
