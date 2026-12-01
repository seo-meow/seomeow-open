// @vitest-environment happy-dom
/**
 * Design-system guards (docs/design-system.md):
 *   - styles.css uses tokens only: no raw colours, motion only through duration/easing tokens;
 *   - every variable styles.css reads is defined in tokens.css; the two dark-theme copies match;
 *   - WCAG 2.2 AA contrast for every text/background and UI pair the spec allows, in both themes;
 *   - prefers-reduced-motion switches motion off in the site and in the embed widget;
 *   - every interactive element on every rendered page has an accessible name;
 *   - the embed widget defaults equal the tokens.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { DEFAULTS, STYLES } from "../../packages/embed/src/styles.js"
import { MONO } from "../src/catalog.js"
import { LANGS } from "../src/i18n.js"
import {
  DEFAULT_DEV_STATE,
  EMPTY_FILTERS,
  type RegistryIndex,
  renderBuild,
  renderDetail,
  renderDevModalBody,
  renderHome,
  renderResults,
  renderSetupModalBody,
} from "../src/render.js"
import { CONNECT_URL, DEFAULT_LOGIN_URL } from "../src/config.js"
import { DOCS } from "../src/docs.js"
import { docPage, renderMarkdown } from "../scripts/docs.js"

const SITE = join(import.meta.dirname, "..")
const TOKENS = readFileSync(join(SITE, "tokens.css"), "utf8")
const STYLES_CSS = readFileSync(join(SITE, "styles.css"), "utf8")
const INDEX_HTML = readFileSync(join(SITE, "index.html"), "utf8")
const registry = JSON.parse(readFileSync(join(SITE, "..", "registry", "index.json"), "utf8")) as RegistryIndex

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "")

/** Declarations of the first block that starts with `selector {`, as a name → value map. */
function block(css: string, selector: string): Record<string, string> {
  const clean = stripComments(css)
  const start = clean.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no block ${selector}`)
  const body = clean.slice(clean.indexOf("{", start) + 1, clean.indexOf("}", start))
  const out: Record<string, string> = {}
  for (const decl of body.split(";")) {
    const m = decl.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/)
    if (m?.[1] && m[2]) out[m[1]] = m[2]
  }
  return out
}

const LIGHT = block(TOKENS, ":root")
const DARK = { ...LIGHT, ...block(TOKENS, ':root[data-theme="dark"]') }
const DARK_SYSTEM = block(TOKENS, ':root:not([data-theme="light"])')

type RGBA = [number, number, number, number]

function parseColor(value: string): RGBA {
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (hex?.[1]) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as RGBA
  const rgba = value.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/)
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])]
  throw new Error(`not a colour: ${value}`)
}

/** A translucent colour composited over an opaque one. */
function over(top: RGBA, bottom: RGBA): RGBA {
  const a = top[3]
  return [0, 1, 2].map((i) => Math.round(top[i]! * a + bottom[i]! * (1 - a))).concat(1) as RGBA
}

function luminance([r, g, b]: RGBA): number {
  const f = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

export function contrast(fg: RGBA, bg: RGBA): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Resolves a token pair in a theme: the background sits on `base` (default surface), the foreground on the background. */
function ratio(theme: Record<string, string>, fg: string, bg: string, base = "--color-surface"): number {
  const baseColor = over(parseColor(theme[base]!), parseColor(theme["--color-bg"]!))
  const bgColor = over(parseColor(theme[bg]!), baseColor)
  return contrast(over(parseColor(theme[fg]!), bgColor), bgColor)
}

/** Text pairs (4.5:1) the spec allows; anything else is not used for text. */
const TEXT_PAIRS: [string, string][] = [
  ["--color-heading", "--color-bg"],
  ["--color-heading", "--color-surface"],
  ["--color-heading", "--color-surface-2"],
  ["--color-text", "--color-bg"],
  ["--color-text", "--color-surface"],
  ["--color-text", "--color-surface-2"],
  ["--color-text", "--color-bg-subtle"],
  ["--color-text-secondary", "--color-bg"],
  ["--color-text-secondary", "--color-surface"],
  ["--color-text-secondary", "--color-surface-2"],
  ["--color-text-secondary", "--color-bg-subtle"],
  ["--color-text-secondary", "--color-neutral-soft"],
  ["--color-text-muted", "--color-bg"],
  ["--color-text-muted", "--color-surface"],
  ["--color-text-muted", "--color-bg-subtle"],
  ["--color-on-primary", "--color-primary"],
  ["--color-on-primary", "--color-primary-hover"],
  ["--color-primary-text", "--color-bg"],
  ["--color-primary-text", "--color-surface"],
  ["--color-link", "--color-bg"],
  ["--color-link", "--color-surface"],
  ["--color-link", "--color-accent-soft"],
  ["--color-on-inverse", "--color-inverse"],
  // Header (B4, the blog header): «Войти», the call to action, the "EN" text button
  ["--color-on-cta", "--color-cta"],
  ["--color-on-cta", "--color-cta-hover"],
  ["--color-login-text", "--color-login-bg"],
  ["--color-login-hover", "--color-login-bg"],
  ["--color-header-icon", "--color-bg"],
  ["--color-login-hover", "--color-bg"],
  ["--color-success", "--color-success-soft"],
  ["--color-warning", "--color-warning-soft"],
  ["--color-danger", "--color-bg"],
  ["--color-danger", "--color-surface"],
  ["--color-terminal-text", "--color-terminal-bg"],
  ["--color-terminal-muted", "--color-terminal-bg"],
  ["--color-terminal-ok", "--color-terminal-bg"],
  ["--color-terminal-arrow", "--color-terminal-bg"],
]

/** Non-text UI pairs (3:1, WCAG 1.4.11): focus ring, icons on tiles, selected-tab underline, invalid border. */
const UI_PAIRS: [string, string][] = [
  ["--color-focus", "--color-bg"],
  ["--color-focus", "--color-surface"],
  ["--color-focus", "--color-surface-2"],
  ["--color-accent", "--color-accent-soft"],
  ["--color-accent", "--color-surface"],
  ["--color-primary", "--color-bg"],
  ["--color-primary", "--color-surface"],
  ["--color-danger-border", "--color-surface"],
  ["--color-header-icon", "--color-bg"],
  ["--color-header-icon-hover", "--color-bg"],
]

describe("tokens", () => {
  for (const [name, theme] of [["light", LIGHT], ["dark", DARK]] as const) {
    for (const [fg, bg] of TEXT_PAIRS) {
      it(`${name}: text ${fg} on ${bg} is at least 4.5:1`, () => {
        expect(ratio(theme, fg, bg)).toBeGreaterThanOrEqual(4.5)
      })
    }
    for (const [fg, bg] of UI_PAIRS) {
      it(`${name}: UI ${fg} on ${bg} is at least 3:1`, () => {
        expect(ratio(theme, fg, bg)).toBeGreaterThanOrEqual(3)
      })
    }
  }

  it("the system dark theme and the manual dark theme are the same values", () => {
    expect(DARK_SYSTEM).toEqual(block(TOKENS, ':root[data-theme="dark"]'))
  })

  it("monogram tiles keep white letters at 4.5:1", () => {
    for (const fill of MONO) expect(contrast(parseColor(LIGHT["--color-on-solid"]!), parseColor(fill))).toBeGreaterThanOrEqual(4.5)
  })

  it("UI motion is never longer than 250ms", () => {
    for (const key of ["--duration-fast", "--duration-base", "--duration-slow"]) {
      expect(Number.parseInt(LIGHT[key]!, 10)).toBeLessThanOrEqual(250)
    }
  })

  it("touch screens get 44px controls", () => {
    expect(TOKENS).toMatch(/@media \(pointer: coarse\), \(max-width: 767px\) \{\s*:root \{\s*--control-h: 44px;\s*--control-h-sm: 44px;/)
  })
})

describe("styles.css uses tokens only", () => {
  const css = stripComments(STYLES_CSS)

  it("has no raw colours", () => {
    expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/gi) ?? []).toEqual([])
  })

  it("reads only variables defined in tokens.css (or set inline by the renderer)", () => {
    const inline = new Set(["--icon", "--tile-bg", "--i"])
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!))
    const missing = [...used].filter((v) => !(v in LIGHT) && !inline.has(v))
    expect(missing).toEqual([])
  })

  it("animates only through duration and easing tokens", () => {
    const transitions = [...css.matchAll(/transition:\s*([^;]+);/g)].map((m) => m[1]!)
    expect(transitions.length).toBeGreaterThan(5)
    for (const value of transitions) {
      for (const part of value.split(",")) {
        expect(part, value).toMatch(/var\(--duration-(fast|base|slow)\) var\(--ease-(standard|out)\)/)
      }
    }
  })

  it("switches motion off under prefers-reduced-motion (site and embed widget)", () => {
    const reduce = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/)?.[1] ?? ""
    expect(reduce).toContain("animation-duration: 0.01ms !important")
    expect(reduce).toContain("animation-iteration-count: 1 !important")
    expect(reduce).toContain("transition-duration: 0.01ms !important")
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ \.term-line:last-child::after \{ animation: none; \} \}/)
    expect(STYLES).toMatch(/prefers-reduced-motion:reduce\)\{\*\{transition:none!important;animation:none!important\}\}/)
  })

  it("draws a visible focus ring, including on cards whose link is stretched", () => {
    expect(css).toContain(":focus-visible { outline: var(--focus-width) solid var(--color-focus)")
    expect(css).toContain(".card:has(.card-link:focus-visible) { outline:")
    expect(css).toContain(".search:focus-within { outline:")
  })

  it("index.html loads tokens.css before styles.css", () => {
    expect(INDEX_HTML.indexOf('href="tokens.css"')).toBeGreaterThan(0)
    expect(INDEX_HTML.indexOf('href="tokens.css"')).toBeLessThan(INDEX_HTML.indexOf('href="styles.css"'))
  })
})

describe("embed widget follows the tokens", () => {
  it("light defaults", () => {
    expect(DEFAULTS.light).toEqual({
      bg: LIGHT["--color-surface"],
      fg: LIGHT["--color-text"],
      muted: LIGHT["--color-text-secondary"],
      border: LIGHT["--color-border"],
      accent: LIGHT["--color-primary"],
      accentFg: LIGHT["--color-on-primary"],
    })
  })

  it("dark defaults", () => {
    expect(DEFAULTS.dark.bg).toBe(DARK["--color-surface"])
    expect(DEFAULTS.dark.fg).toBe(DARK["--color-text"])
    expect(DEFAULTS.dark.muted).toBe(DARK["--color-text-muted"])
    expect(DEFAULTS.dark.accent).toBe(DARK["--color-primary-text"])
  })

  for (const theme of ["light", "dark"] as const) {
    it(`${theme}: text pairs pass AA`, () => {
      const t = DEFAULTS[theme]
      const c = (a: string, b: string) => contrast(parseColor(a), parseColor(b))
      expect(c(t.fg, t.bg)).toBeGreaterThanOrEqual(4.5)
      expect(c(t.muted, t.bg)).toBeGreaterThanOrEqual(4.5)
      expect(c(t.accent, t.bg)).toBeGreaterThanOrEqual(4.5)
      expect(c(t.accentFg, t.accent)).toBeGreaterThanOrEqual(4.5)
    })
  }
})

// ---------- accessible names ----------

const INTERACTIVE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="tab"], [tabindex]:not([tabindex="-1"])'

function visibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ""
  if (!(node instanceof Element)) return ""
  if (node.getAttribute("aria-hidden") === "true") return ""
  if (node instanceof HTMLImageElement) return node.alt
  return [...node.childNodes].map(visibleText).join("")
}

/** A simplified accessible-name computation: labelledby, label, aria-label, content, title. */
function accessibleName(el: Element, doc: Document): string {
  const labelledby = el.getAttribute("aria-labelledby")
  if (labelledby) return labelledby.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? "").join(" ").trim()
  const label = el.getAttribute("aria-label")
  if (label?.trim()) return label.trim()
  if (el.matches("input, select, textarea")) {
    const byFor = el.id ? doc.querySelector(`label[for="${el.id}"]`) : null
    const wrap = el.closest("label")
    const text = (byFor ?? wrap) ? visibleText((byFor ?? wrap)!).trim() : ""
    return text || el.getAttribute("title")?.trim() || ""
  }
  return visibleText(el).replace(/\s+/g, " ").trim() || el.getAttribute("title")?.trim() || ""
}

function unnamed(html: string): string[] {
  const doc = document.implementation.createHTMLDocument("t")
  doc.body.innerHTML = html
  return [...doc.querySelectorAll(INTERACTIVE)]
    .filter((el) => !accessibleName(el, doc))
    .map((el) => el.outerHTML.slice(0, 120))
}

function focusableInsideHidden(html: string): string[] {
  const doc = document.implementation.createHTMLDocument("t")
  doc.body.innerHTML = html
  return [...doc.querySelectorAll('[aria-hidden="true"]')]
    .flatMap((hidden) => [...hidden.querySelectorAll(INTERACTIVE)])
    .map((el) => el.outerHTML.slice(0, 120))
}

describe("header follows the blog header (B4)", () => {
  const docHtml = docPage(DOCS[0]!, renderMarkdown("# T", DOCS[0]!.source, "ru", false), { showGithub: false, assetVersion: () => "" })
  for (const [name, html] of [["index.html", INDEX_HTML], ["doc page", docHtml]] as const) {
    it(`${name}: search and theme are ghost icon buttons, then «Войти» and the blue call to action`, () => {
      const doc = document.implementation.createHTMLDocument("t")
      doc.body.innerHTML = html.replace(/[\s\S]*<body[^>]*>/, "").replace(/<\/body>[\s\S]*/, "")
      const right = doc.querySelector(".nav-right")!
      const names = [...right.querySelectorAll(INTERACTIVE)].map((el) => accessibleName(el, doc))
      const expected = ["Поиск", "Переключить тему", ...(name === "index.html" ? ["EN: switch to English"] : []), "Войти", "Подключить канал", "Меню"]
      expect(names).toEqual(expected)
      expect(right.querySelector("[data-search]")!.classList.contains("hdr-icon")).toBe(true)
      expect(right.querySelector("[data-theme-toggle]")!.classList.contains("hdr-icon")).toBe(true)
      expect(right.querySelector("[data-theme-toggle]")!.hasAttribute("aria-pressed")).toBe(false)
      expect(right.querySelector("[data-login]")!.getAttribute("href")).toBe(DEFAULT_LOGIN_URL)
      expect(right.querySelector(".btn-cta")!.getAttribute("href")).toBe(CONNECT_URL)
      // lucide glyphs, stroke 2, as on the blog
      for (const svg of right.querySelectorAll("svg")) expect(svg.getAttribute("stroke-width")).toBe("2")
      expect(right.querySelector("[data-search] path")!.getAttribute("d")).toBe("m21 21-4.34-4.34")
    })
  }
  it("light theme shows the moon, dark the sun (the theme it switches to)", () => {
    const css = stripComments(STYLES_CSS)
    expect(css).toContain(".i-sun { display: none; }")
    expect(css).toContain(':root[data-theme="dark"] .i-moon { display: none; }')
  })
  it("the login goes to the SeoMeow Keycloak (realm seomeow-user) and returns to the marketplace", () => {
    const url = new URL(DEFAULT_LOGIN_URL)
    expect(url.origin + url.pathname).toBe("https://auth.seomeow.com/realms/seomeow-user/protocol/openid-connect/auth")
    expect(url.searchParams.get("client_id")).toBe("website")
    expect(url.searchParams.get("redirect_uri")).toBe("https://extensions.seomeow.com/")
  })
})

describe("every interactive element has an accessible name", () => {
  const pages: [string, string][] = [["index.html chrome", INDEX_HTML.replace(/[\s\S]*<body>/, "").replace(/<\/body>[\s\S]*/, "")]]
  for (const lang of LANGS) {
    pages.push([`home ${lang}`, renderHome(registry, lang)])
    pages.push([`empty search ${lang}`, renderResults(registry, lang, { ...EMPTY_FILTERS, query: "zzzzqqq" })])
    pages.push([`build ${lang}`, renderBuild(lang, registry, { ...DEFAULT_DEV_STATE, extId: registry.extensions[0]!.id })])
    pages.push([`modal new ${lang}`, renderDevModalBody(registry, lang, { ...DEFAULT_DEV_STATE, extId: registry.extensions[0]!.id })])
    pages.push([`modal customize ${lang}`, renderDevModalBody(registry, lang, { ...DEFAULT_DEV_STATE, mode: "customize", extId: "embed" })])
    pages.push([`not found ${lang}`, renderDetail(registry, "no-such-extension", lang)])
    for (const id of ["rss", "translate", "insights"]) {
      pages.push([`setup modal ${id} ${lang}`, renderSetupModalBody(registry, lang, { tool: "claude", extId: id, channel: "" })])
    }
    for (const ext of registry.extensions) pages.push([`detail ${ext.id} ${lang}`, renderDetail(registry, ext.id, lang)])
  }

  for (const doc of DOCS) {
    const md = readFileSync(join(SITE, "..", doc.source), "utf8")
    const html = docPage(doc, renderMarkdown(md, doc.source, doc.lang, false), { showGithub: false, assetVersion: () => "" })
    pages.push([`doc page ${doc.slug}`, html.replace(/[\s\S]*<body[^>]*>/, "").replace(/<\/body>[\s\S]*/, "")])
  }

  for (const [name, html] of pages) {
    it(name, () => {
      expect(unnamed(html)).toEqual([])
      expect(focusableInsideHidden(html)).toEqual([])
    })
  }
})
