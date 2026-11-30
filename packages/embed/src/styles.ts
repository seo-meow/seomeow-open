/**
 * Shadow DOM styles. Override from the page with CSS custom properties on `seomeow-feed`.
 * Defaults are the SeoMeow design tokens (site/tokens.css, docs/design-system.md): light =
 * bg/surface, text, text-secondary, border, primary, on-primary; dark = surface #171717 and
 * primary-text #818cf8 (the dark primary #605dff is under 4.5:1 as text on that surface).
 * packages/embed/test/styles.test.ts keeps these values equal to the tokens.
 */
export const DEFAULTS = {
  light: { bg: "#ffffff", fg: "#18181b", muted: "#52525b", border: "#e5e7eb", accent: "#422ad5", accentFg: "#e0e7ff" },
  dark: { bg: "#171717", fg: "#e5e5e5", muted: "#a1a1a1", border: "#2e2e2e", accent: "#818cf8", accentFg: "#0a0a0a" },
} as const

const vars = (t: (typeof DEFAULTS)["light" | "dark"]) =>
  `--sm-bg:var(--seomeow-bg,${t.bg});--sm-fg:var(--seomeow-fg,${t.fg});--sm-muted:var(--seomeow-muted,${t.muted});--sm-border:var(--seomeow-border,${t.border});--sm-accent:var(--seomeow-accent,${t.accent});--sm-accent-fg:var(--seomeow-accent-fg,${t.accentFg})`

export const STYLES = `
:host{${vars(DEFAULTS.light)};--sm-radius:var(--seomeow-radius,16px);--sm-control-h:40px;display:block;font-family:var(--seomeow-font,Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);color:var(--sm-fg);line-height:1.5}
:host([theme=dark]){${vars(DEFAULTS.dark)}}
@media (prefers-color-scheme:dark){:host([theme=auto]){${vars(DEFAULTS.dark)}}}
@media (pointer:coarse){:host{--sm-control-h:44px}}
*{box-sizing:border-box}
.feed{background:var(--sm-bg);border:1px solid var(--sm-border);border-radius:var(--sm-radius);padding:16px}
.head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.avatar{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none}
.who{display:flex;flex-direction:column;min-width:0;flex:1 1 160px}
.name{font-weight:600;color:inherit;text-decoration:none;overflow-wrap:anywhere}
.meta,.date{color:var(--sm-muted);font-size:.875em}
.subscribe,.retry{display:inline-flex;align-items:center;min-height:var(--sm-control-h);background:var(--sm-accent);color:var(--sm-accent-fg);border:0;border-radius:8px;padding:0 16px;font:inherit;font-size:.875em;font-weight:600;text-decoration:none;white-space:nowrap;cursor:pointer;transition:filter 200ms cubic-bezier(.4,0,.2,1)}
.subscribe:hover,.retry:hover{filter:brightness(1.1)}
.list{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.card{display:flex;gap:12px;border-top:1px solid var(--sm-border);padding-top:12px}
.cover{width:96px;height:72px;object-fit:cover;border-radius:12px;flex:none;background:var(--sm-border)}
.body{min-width:0}
.title{font-size:1em;margin:4px 0;font-weight:600;line-height:1.375;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.link{color:inherit;text-decoration:none}
.link:hover,.name:hover,.all:hover{text-decoration:underline}
.desc{margin:0;color:var(--sm-muted);font-size:.875em;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.foot{margin-top:12px;border-top:1px solid var(--sm-border);padding-top:8px}
.all{display:inline-flex;align-items:center;min-height:var(--sm-control-h);color:var(--sm-accent);text-decoration:none;font-weight:600;font-size:.875em}
.status{margin:0;padding:12px 16px;color:var(--sm-muted);background:var(--sm-bg);border:1px solid var(--sm-border);border-radius:var(--sm-radius);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
a:focus-visible,button:focus-visible{outline:2px solid var(--sm-accent);outline-offset:2px;border-radius:4px}
@media (max-width:420px){.cover{width:72px;height:56px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`
