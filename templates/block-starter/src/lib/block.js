/**
 * Block contract (RFC 0002): a block is a small module the service renders into a sandboxed
 * frame document. Shape:
 *
 *   export default defineBlock({
 *     id: "subscribe",                        // a-z, 0-9, hyphens
 *     title: { ru: "...", en: "..." },
 *     slots: ["post-bottom", "site-footer"], // where it may stand; "head" is never allowed
 *     minHeight: 120,                         // space the page reserves before the frame loads
 *     async load({ api, post, slot, lang, env }) { return data },   // server side, public API only
 *     render({ data, post, slot, lang, state }) { return html`...` }, // server side, escaped HTML
 *     css: "...",                             // inline <style> with a nonce
 *     script: "...",                          // optional inline <script> with a nonce, runs in the frame
 *     async submit({ form, api, env, store }) { return state }      // optional POST handler (forms)
 *   })
 */
import { SLOTS, resizeScript } from "./frame-contract.js"
import { esc } from "./html.js"
import { submitRelayScript } from "./single-origin.js"

const ID = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/

export function defineBlock(block) {
  if (!block || typeof block !== "object") throw new TypeError("defineBlock expects an object")
  if (!ID.test(String(block.id))) throw new TypeError(`block id "${block.id}" must be lowercase letters, digits and hyphens`)
  if (typeof block.render !== "function") throw new TypeError(`block ${block.id}: render() is required`)
  const slots = Array.isArray(block.slots) && block.slots.length ? block.slots : ["post-bottom"]
  for (const slot of slots) {
    if (!Object.prototype.hasOwnProperty.call(SLOTS, slot)) throw new TypeError(`block ${block.id}: unknown slot "${slot}"`)
  }
  return Object.freeze({
    title: { ru: block.id, en: block.id },
    minHeight: 120,
    css: "",
    script: "",
    load: async () => ({}),
    ...block,
    slots,
  })
}

/** Base styles every block document gets: the SeoMeow blog look, light and dark. */
export const BASE_CSS = `
:root{color-scheme:light;--bg:#ffffff;--surface:#f9fafb;--border:#e5e7eb;--text:#18181b;--muted:#52525b;--heading:#020618;--cta:#155dfc;--cta-hover:#1447e6;--on-cta:#ffffff;--link:#2563eb;--focus:#422ad5;--radius:14px;--ok:#166534;--ok-soft:#dcfce7;--err:#b91c1c;--err-soft:#fee2e2}
:root[data-theme=dark]{color-scheme:dark;--bg:#030712;--surface:#111827;--border:#374151;--text:#e5e7eb;--muted:#a1a1aa;--heading:#f9fafb;--cta:#155dfc;--cta-hover:#3080ff;--link:#54a2ff;--focus:#a5b4fc;--ok:#86efac;--ok-soft:#052e16;--err:#fca5a5;--err-soft:#450a0a}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;--bg:#030712;--surface:#111827;--border:#374151;--text:#e5e7eb;--muted:#a1a1aa;--heading:#f9fafb;--cta:#155dfc;--cta-hover:#3080ff;--link:#54a2ff;--focus:#a5b4fc;--ok:#86efac;--ok-soft:#052e16;--err:#fca5a5;--err-soft:#450a0a}}
*{box-sizing:border-box}
html,body{margin:0;background:transparent;color:var(--text);font:16px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
body{padding:2px}
a{color:var(--link)}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.sm-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:20px}
.sm-title{margin:0 0 4px;color:var(--heading);font-size:18px;line-height:1.35;font-weight:700}
.sm-muted{color:var(--muted);font-size:14px}
.sm-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 16px;border-radius:var(--radius);border:0;background:var(--cta);color:var(--on-cta);font:600 14px/1 inherit;font-family:inherit;text-decoration:none;cursor:pointer;transition:background-color .2s cubic-bezier(.4,0,.2,1)}
.sm-btn:hover{background:var(--cta-hover)}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`

/**
 * Full HTML document of one block, with the resize script. `frameNonce` is the per-frame nonce
 * from the frame address; `relay` adds the form relay of the dev single-origin mode.
 */
export function blockDocument({ block, body, lang, theme, nonce, frameNonce = "", relay = false }) {
  const themeAttr = theme === "dark" || theme === "light" ? ` data-theme="${theme}"` : ""
  const title = block.title?.[lang] ?? block.id
  return `<!doctype html>
<html lang="${lang === "en" ? "en" : "ru"}"${themeAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style nonce="${nonce}">${BASE_CSS}${block.css ?? ""}</style>
</head>
<body>
${body}
<script nonce="${nonce}">${resizeScript(frameNonce)}${relay ? submitRelayScript(frameNonce) : ""}${block.script ?? ""}</script>
</body>
</html>`
}
