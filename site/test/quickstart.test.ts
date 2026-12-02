import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import type { RegistryIndex } from "@seomeow/sdk"
import { INDEX_FILE } from "../../registry/scripts/paths.js"
import {
  BOLT_URL,
  CLOUDFLARE_DEPLOY_URL,
  LOCAL_COMMAND,
  STACKBLITZ_URL,
  STARTER_PATH,
  STARTER_REF,
  STARTER_TREE_URL,
  VERCEL_DEPLOY_URL,
  renderQuickstart,
} from "../src/quickstart.js"
import { DEFAULT_DEV_STATE, renderBuild, renderDevModalBody } from "../src/render.js"

const REPO = join(import.meta.dirname, "..", "..")
const STARTER = join(REPO, STARTER_PATH)
const registry = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as RegistryIndex

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (["node_modules", ".data", "public", ".wrangler", ".vercel"].includes(name)) return []
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

describe("quickstart links", () => {
  it("all three links come from one branch constant", () => {
    expect(STARTER_TREE_URL).toBe(`https://github.com/seo-meow/seomeow-open/tree/${STARTER_REF}/templates/block-starter`)
    expect(STACKBLITZ_URL).toBe(`https://stackblitz.com/github/seo-meow/seomeow-open/tree/${STARTER_REF}/templates/block-starter?file=src%2Fblocks%2Fsubscribe.js`)
    expect(BOLT_URL).toBe(`https://bolt.new/~/github.com/seo-meow/seomeow-open/tree/${STARTER_REF}/templates/block-starter`)
    expect(CLOUDFLARE_DEPLOY_URL).toBe(`https://deploy.workers.cloudflare.com/?url=${encodeURIComponent(STARTER_TREE_URL)}`)
    expect(new URL(VERCEL_DEPLOY_URL).searchParams.get("repository-url")).toBe(STARTER_TREE_URL)
    expect(new URL(VERCEL_DEPLOY_URL).searchParams.get("env")).toBe("SEOMEOW_CHANNEL")
    // No other file of the site builds a starter link with the branch: switching to main is one edit.
    // A search of source text for spelled-out link builders, not a URL check: any file that names
    // one of these services or the starter path is a second place to edit.
    const markers = [`${STARTER_REF}/templates/block-starter`, "stackblitz.com", "bolt.new/~", "deploy.workers.cloudflare.com", "vercel.com/new"]
    const spelled = walk(join(REPO, "site", "src")).filter((f) => {
      const text = readFileSync(f, "utf8")
      return markers.some((marker) => text.includes(marker))
    })
    expect(spelled.map((f) => relative(REPO, f))).toEqual(["site/src/quickstart.ts"])
  })

  it("the starter README, START-HERE and the site use the same links", () => {
    const readme = readFileSync(join(STARTER, "README.md"), "utf8")
    const start = readFileSync(join(REPO, "docs", "oss", "START-HERE.md"), "utf8")
    for (const doc of [readme, start]) {
      expect(doc).toContain(STACKBLITZ_URL)
      expect(doc).toContain(BOLT_URL)
      expect(doc).toContain(CLOUDFLARE_DEPLOY_URL)
      expect(doc).toContain(VERCEL_DEPLOY_URL)
    }
  })
})

describe("quickstart block on the build page and in the developer modal", () => {
  it("shows the three actions with safe external links", () => {
    for (const lang of ["ru", "en"] as const) {
      const html = renderQuickstart(lang, "docs/rfc-0002.html")
      for (const href of [STACKBLITZ_URL, BOLT_URL, CLOUDFLARE_DEPLOY_URL, VERCEL_DEPLOY_URL]) {
        const escaped = href.replaceAll("&", "&amp;")
        expect(html).toContain(`href="${escaped}" target="_blank" rel="noopener"`)
      }
      expect(html).toContain("data-copy-prompt")
      expect(html).toContain("data-copy-label")
      expect(html).toContain('href="docs/rfc-0002.html"')
      expect(html).toContain(LOCAL_COMMAND.replaceAll("&", "&amp;"))
      expect(html).not.toMatch(/<script|on[a-z]+=/i)
    }
    expect(renderQuickstart("ru", "x")).toContain("Открыть в браузере за 10 секунд")
    expect(renderQuickstart("ru", "x")).toContain("Скопировать промпт для ИИ-чата")
    expect(renderQuickstart("ru", "x")).toContain("Открыть с ИИ (bolt.new)")
    const ru = renderQuickstart("ru", "x")
    expect(ru.indexOf('data-qs="bolt"')).toBeGreaterThan(ru.indexOf('data-qs="stackblitz"'))
    expect(ru.indexOf('data-qs="bolt"')).toBeLessThan(ru.indexOf('data-qs="cloudflare"'))
    expect(renderQuickstart("en", "x")).toContain("Open in the browser in 10 seconds")
  })

  it("is the first thing on the build page and in both modal modes", () => {
    const build = renderBuild("ru", registry)
    const kit = build.indexOf("data-devkit")
    expect(kit).toBeGreaterThan(0)
    expect(build.indexOf("data-quickstart")).toBeGreaterThan(kit)
    expect(build.indexOf("data-quickstart")).toBeLessThan(build.indexOf("data-dev-prompt"))
    const ext = registry.extensions[0]!.id
    expect(renderDevModalBody(registry, "ru", { ...DEFAULT_DEV_STATE, mode: "customize", extId: ext })).toContain("data-quickstart")
    expect(renderDevModalBody(registry, "en", DEFAULT_DEV_STATE)).toContain("data-quickstart")
  })

  it("the copy button copies the same prompt as the prompt box", () => {
    const build = renderBuild("ru", registry)
    const kit = build.slice(build.indexOf("data-devkit"))
    expect((kit.match(/data-copy-prompt/g) ?? []).length).toBe(2)
  })
})

describe("quickstart picture matches the starter", () => {
  it("the code in the picture lists the same slots as src/blocks/subscribe.js, and the block stands in one of them", () => {
    const real = readFileSync(join(STARTER, "src", "blocks", "subscribe.js"), "utf8").match(/slots:\s*\[([^\]]*)\]/)?.[1] ?? ""
    const slots = [...real.matchAll(/["']([a-z-]+)["']/g)].map((m) => m[1])
    expect(slots.length).toBeGreaterThan(0)
    const html = renderQuickstart("ru", "#")
    const shown = html.match(/slots: \[(.*?)\]/)?.[1] ?? ""
    expect([...shown.matchAll(/&quot;([a-z-]+)&quot;/g)].map((m) => m[1])).toEqual(slots)
    const slotLabel = html.match(/qs-slot-name">[^<]*?([a-z-]+)</)?.[1]
    expect(slots).toContain(slotLabel)
  })
})

describe("block starter is standalone (StackBlitz, Cloudflare, Vercel)", () => {
  const pkg = JSON.parse(readFileSync(join(STARTER, "package.json"), "utf8")) as Record<string, any>

  it("has no dependencies and starts the preview with npm run dev", () => {
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.devDependencies).toBeUndefined()
    expect(pkg.type).toBe("module")
    expect(pkg.scripts.dev).toBe("node bin/seomeow.js dev")
    expect(pkg.scripts.start).toBe(pkg.scripts.dev)
    const rc = JSON.parse(readFileSync(join(STARTER, ".stackblitzrc"), "utf8")) as { startCommand: string; env: Record<string, string> }
    expect(rc.startCommand).toBe("npm run dev")
    // StackBlitz: one origin for the preview and the blocks (frames as sandboxed srcdoc).
    expect(rc.env.SEOMEOW_DEV_SINGLE_ORIGIN).toBe("1")
  })

  it("ships instructions for AI assistants: AGENTS.md, CLAUDE.md, .bolt/prompt, Cursor rule", () => {
    const agents = readFileSync(join(STARTER, "AGENTS.md"), "utf8")
    for (const word of ["defineBlock", "site-header", "post-bottom", "sidebar", "site-footer", "api.channel()", "npm run dev", "allow-same-origin", "No secrets"]) {
      expect(agents).toContain(word)
    }
    expect(readFileSync(join(STARTER, "CLAUDE.md"), "utf8")).toContain("AGENTS.md")
    expect(readFileSync(join(STARTER, ".bolt", "prompt"), "utf8")).toContain("AGENTS.md")
    const cursor = readFileSync(join(STARTER, ".cursor", "rules", "seomeow-block.mdc"), "utf8")
    expect(cursor.startsWith("---\ndescription:")).toBe(true)
    expect(cursor).toContain("AGENTS.md")
  })

  it("imports nothing outside its own folder and no npm packages", () => {
    const offenders: string[] = []
    for (const file of walk(STARTER).filter((f) => f.endsWith(".js"))) {
      const text = readFileSync(file, "utf8")
      for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
        const spec = m[1] ?? m[2] ?? ""
        if (spec.startsWith("node:")) continue
        if (spec.startsWith("/__dev/")) continue // served by the dev server to the browser
        if (!spec.startsWith(".")) {
          offenders.push(`${relative(REPO, file)}: ${spec}`)
          continue
        }
        const target = resolve(dirname(file), spec)
        if (!target.startsWith(STARTER) || !existsSync(target)) offenders.push(`${relative(REPO, file)}: ${spec}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it("Cloudflare and Vercel configs point at the shared handler", () => {
    const wrangler = readFileSync(join(STARTER, "wrangler.jsonc"), "utf8")
    expect(wrangler).toMatch(/"main": "src\/worker\.js"/)
    expect(wrangler).toMatch(/"SEOMEOW_CHANNEL"/)
    const vercel = JSON.parse(readFileSync(join(STARTER, "vercel.json"), "utf8")) as { rewrites: { source: string; destination: string }[] }
    expect(vercel.rewrites).toEqual([{ source: "/(.*)", destination: "/api/handler?__path=$1" }])
    expect(existsSync(join(STARTER, "api", "handler.js"))).toBe(true)
  })
})
