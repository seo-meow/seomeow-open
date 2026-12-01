/**
 * The block frame contract (RFC 0002, "Слоты на блоге"). The same file runs in Node (block server,
 * tests) and in the browser (the dev preview page), so it imports nothing.
 *
 * A third-party block reaches a blog page only as an <iframe> from a separate origin with these
 * sandbox flags. The page sets them, never the block. The block can only ask for a new height.
 */

/** Sandbox flags of a block frame. No allow-same-origin: the block document has an opaque origin. */
export const FRAME_SANDBOX = "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"

/** Flags a block frame must never get. */
export const FORBIDDEN_SANDBOX_TOKENS = Object.freeze([
  "allow-same-origin",
  "allow-top-navigation",
  "allow-top-navigation-by-user-activation",
  "allow-top-navigation-to-custom-protocols",
  "allow-modals",
  "allow-pointer-lock",
  "allow-presentation",
  "allow-downloads",
  "allow-orientation-lock",
  "allow-storage-access-by-user-activation",
])

/** Permissions policy of a block frame: nothing (no camera, microphone, geolocation, payment). */
export const FRAME_ALLOW = ""

export const FRAME_REFERRER_POLICY = "no-referrer"

/** The only message a page accepts from a block frame. */
export const RESIZE_MESSAGE = "seomeow:resize"

/** Slots open to third-party blocks and their height limits in px. `head` is never one of them. */
export const SLOTS = Object.freeze({
  "site-header": { max: 120 },
  "post-bottom": { max: 1200 },
  sidebar: { max: 1200 },
  "site-footer": { max: 1200 },
})

export const MIN_HEIGHT = 0
export const MAX_HEIGHT = 1200

/** At most this many third-party blocks in one slot and on one page. */
export const MAX_BLOCKS_PER_SLOT = 3
export const MAX_FRAMES_PER_PAGE = 3

export function isSlot(slot) {
  return typeof slot === "string" && Object.prototype.hasOwnProperty.call(SLOTS, slot)
}

/** True when a sandbox value has no forbidden flag and keeps scripts away from the page origin. */
export function isSafeSandbox(value) {
  if (typeof value !== "string") return false
  const tokens = value.trim().split(/\s+/).filter(Boolean)
  const allowed = new Set(FRAME_SANDBOX.split(" "))
  return tokens.every((t) => allowed.has(t.toLowerCase()) && !FORBIDDEN_SANDBOX_TOKENS.includes(t.toLowerCase()))
}

/** Clamps a requested height to the slot limits; null when it is not a finite number. */
export function clampHeight(slot, height) {
  if (typeof height !== "number" || !Number.isFinite(height)) return null
  const max = isSlot(slot) ? SLOTS[slot].max : MAX_HEIGHT
  return Math.round(Math.min(max, Math.max(MIN_HEIGHT, height)))
}

/**
 * Host side of the resize protocol. Returns the new height, or null when the message must be
 * ignored. Accepted only when:
 * - the message comes from this very frame's window (event.source), not from any other frame;
 * - its origin is opaque ("null"): proof that the sandbox without allow-same-origin is in effect.
 *   A message with the page's own origin, or any real origin, is dropped;
 * - the data is exactly { type: "seomeow:resize", height: <finite number> }.
 */
export function acceptResize(event, frame) {
  if (!event || !frame || !frame.window) return null
  if (event.source !== frame.window) return null
  if (event.origin !== "null") return null
  const data = event.data
  if (!data || typeof data !== "object" || Array.isArray(data)) return null
  if (data.type !== RESIZE_MESSAGE) return null
  const keys = Object.keys(data)
  if (keys.some((k) => k !== "type" && k !== "height")) return null
  return clampHeight(frame.slot, data.height)
}

/** Query a page passes to a block document. Nothing else crosses into the frame. */
export function blockQuery({ channel, post, slot, lang, theme }) {
  const params = new URLSearchParams()
  if (channel) params.set("channel", channel)
  if (post) params.set("post", post)
  if (slot) params.set("slot", slot)
  params.set("lang", lang === "en" ? "en" : "ru")
  if (theme === "dark" || theme === "light") params.set("theme", theme)
  return params.toString()
}

/** Attributes of a block frame. The block origin must differ from the page origin. */
export function frameAttributes({ src, title, slot, minHeight = 0 }) {
  const height = clampHeight(slot, minHeight) ?? 0
  return {
    src,
    title: String(title || "SeoMeow block"),
    sandbox: FRAME_SANDBOX,
    allow: FRAME_ALLOW,
    referrerpolicy: FRAME_REFERRER_POLICY,
    loading: "lazy",
    "data-slot": slot,
    "data-min-height": String(height),
  }
}

/**
 * The script a block document runs to report its height. targetOrigin is "*" on purpose: the
 * frame has an opaque origin and does not know the page; the message carries only a number.
 */
export const RESIZE_SCRIPT = `(function(){var last=-1;function send(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(h!==last){last=h;parent.postMessage({type:${JSON.stringify(RESIZE_MESSAGE)},height:h},"*")}}if(typeof ResizeObserver==="function"){new ResizeObserver(send).observe(document.documentElement)}addEventListener("load",send);send()})();`
