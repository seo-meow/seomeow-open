import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import type { RegistryIndex } from "@seomeow/sdk"
import { buildDemoPages, DEMO_PAGES } from "../demo-pages/index.js"
import { ctaLabel } from "../demo-pages/kit.js"

const registry = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "registry", "index.json"), "utf8")) as RegistryIndex
const ids = Object.keys(DEMO_PAGES)

/** Every file under dir, relative to it. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p).map((f) => join(name, f)) : [name]
  })
}

describe("demo pages from saved public data (site/demo-pages)", () => {
  let out = ""
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), "seomeow-demo-pages-"))
    buildDemoPages(out)
  })
  afterAll(() => rmSync(out, { recursive: true, force: true }))

  it("the eight extensions without a live example each get a page", () => {
    expect(ids.sort()).toEqual(["ads-erid", "ai-alt", "audio2text", "custom-domain", "indexnow", "rss", "site-sync", "translate"])
    for (const id of ids) expect(existsSync(join(out, id, "index.html")), id).toBe(true)
  })

  it("every manifest of those extensions links its page as the first example", () => {
    for (const id of ids) {
      const ext = registry.extensions.find((e) => e.id === id)!
      expect(ext.examples?.[0]?.url, id).toBe(`demo/${id}/`)
    }
  })

  it("first screen: a heading and one button to the extension's setup, with the label of the extension page", () => {
    for (const id of ids) {
      const html = readFileSync(join(out, id, "index.html"), "utf8")
      const ext = registry.extensions.find((e) => e.id === id)!
      const intro = html.slice(html.indexOf('<div class="intro">'), html.indexOf("</h1>") + 400)
      expect(html.match(/<h1>/g)?.length, id).toBe(1)
      expect(html.match(/class="cta"/g)?.length, id).toBe(1)
      expect(intro, id).toContain(`href="../../#/ext/${id}?open=setup">${ctaLabel(ext)}</a>`)
      expect(html, id).toContain('<footer class="sources">')
    }
  })

  it("nothing is loaded from another host when a page opens: no external src, stylesheet or iframe", () => {
    for (const id of ids) {
      for (const f of files(join(out, id)).filter((f) => f.endsWith(".html"))) {
        const html = readFileSync(join(out, id, f), "utf8")
        const loads = [...html.matchAll(/<(?:img|script|iframe|audio|video|source)\b[^>]*\ssrc="([^"]+)"|<link\b[^>]*rel="(?:stylesheet|preload|icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1] ?? m[2]!)
        for (const url of loads) {
          expect(/^(?:https?:)?\/\//.test(url), `${id}/${f}: ${url}`).toBe(false)
          // A relative address points at a file the build wrote (the site root holds tokens.css and fonts/).
          const target = join(out, id, dirname(f), url.split(/[?#]/)[0]!)
          const outside = relative(out, target).startsWith("..")
          if (!outside) expect(existsSync(target), `${id}/${f}: ${url}`).toBe(true)
        }
        expect(/@import|url\((?:https?:)?\/\//.test(html), `${id}/${f}`).toBe(false)
      }
    }
  })

  it("translate: the real post next to translations made by the service, not by hand", () => {
    const html = readFileSync(join(out, "translate", "index.html"), "utf8")
    expect(html).toContain("Последний год работаю над проектом")
    expect(html).toContain('lang="en"')
    expect(html).toContain('lang="de"')
    expect(html).toContain("openai/gpt-4o-mini")
  })

  it("rss: the three feeds and the service's own browser page", () => {
    const html = readFileSync(join(out, "rss", "index.html"), "utf8")
    expect(html).toContain("&lt;rss version=&quot;2.0&quot;")
    expect(html).toContain("&lt;feed xmlns=&quot;http://www.w3.org/2005/Atom&quot;")
    expect(html).toContain("https://jsonfeed.org/version/1.1")
    expect(readFileSync(join(out, "rss", "browser.html"), "utf8")).toContain("Aleksandr Palchikov")
  })

  it("indexnow: one request per engine, the key hidden, no engine answers", () => {
    const html = readFileSync(join(out, "indexnow", "index.html"), "utf8")
    for (const engine of ["Bing", "Яндекс", "Seznam", "Naver", "Yep", "Amazon"]) expect(html).toContain(`<strong>${engine}</strong>`)
    expect(html).toContain("key=KEY")
    expect(html).not.toMatch(/HTTP\/1\.1 (?:200|202|4\d\d)/)
  })

  it("no server address of the SeoMeow network in the saved data", () => {
    const data = join(import.meta.dirname, "..", "demo-pages", "data")
    for (const f of files(data).filter((f) => /\.(json|html|xml|conf|txt)$|Caddyfile$/.test(f))) {
      const ips = (readFileSync(join(data, f), "utf8").match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? []).filter((ip) => ip !== "127.0.0.1")
      expect(ips, f).toEqual([])
    }
  })
})
