/** Response headers of the block service: strict CSP for block documents, safe JSON. */

/** Pages allowed to embed a block in production: SeoMeow blogs (plus SEOMEOW_FRAME_ANCESTORS). */
export const PROD_FRAME_ANCESTORS = Object.freeze(["https://*.seomeow.com"])

/**
 * Pages allowed to embed a block in dev: the local preview on any port and the StackBlitz
 * preview (stackblitz.com wraps the preview page, and frame-ancestors checks every ancestor).
 */
export const DEV_FRAME_ANCESTORS = Object.freeze([
  "http://localhost:*",
  "http://127.0.0.1:*",
  "https://*.webcontainer.io",
  "https://*.webcontainer-api.io",
  "https://stackblitz.com",
  "https://*.stackblitz.com",
  "https://*.stackblitz.io",
])

/** Sandbox the block document gets even when someone opens its URL directly. */
export const CSP_SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"

/** A source list entry is a scheme+host pattern without spaces, quotes or semicolons. */
function sourceOk(value) {
  return typeof value === "string" && /^https?:\/\/[a-z0-9*.-]+(?::(?:\d{1,5}|\*))?$/i.test(value)
}

export function frameAncestors({ dev = false, extra = [] } = {}) {
  const base = dev ? DEV_FRAME_ANCESTORS : PROD_FRAME_ANCESTORS
  return [...base, ...extra.filter(sourceOk)]
}

/** Random nonce for the one inline <style> and <script> of a block document. */
export function makeNonce() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/=+$/, "")
}

/**
 * CSP of a block document:
 * - scripts and styles only with the nonce (no 'unsafe-inline', no eval, no external scripts);
 * - images only from the channel blog and data: (fixtures);
 * - fetch/XHR and form posts only back to this service;
 * - no plugins, no <base>, no nested frames;
 * - frame-ancestors: only SeoMeow blogs (or the local preview in dev);
 * - sandbox: the same flags as the frame, also when the URL is opened directly.
 */
export function blockCsp({ nonce, ancestors, imgOrigins = [] }) {
  const img = ["data:", ...imgOrigins.filter(sourceOk)]
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    `img-src ${img.join(" ")}`,
    "font-src 'none'",
    "connect-src 'self'",
    "form-action 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
    CSP_SANDBOX,
  ].join("; ")
}

export function blockDocumentHeaders({ nonce, ancestors, imgOrigins }) {
  return {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": blockCsp({ nonce, ancestors, imgOrigins }),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "x-robots-tag": "noindex",
    "cache-control": "no-store",
  }
}

/** JSON: never sniffed as HTML, never framed. Public read-only data may allow any origin. */
export function jsonHeaders({ cors = false } = {}) {
  return {
    "content-type": "application/json; charset=utf-8",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    ...(cors ? { "access-control-allow-origin": "*" } : {}),
  }
}

export function textHeaders(type = "text/plain; charset=utf-8") {
  return {
    "content-type": type,
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  }
}
