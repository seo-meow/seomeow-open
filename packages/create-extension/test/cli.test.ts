import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseDocument } from "yaml"
import { describe, expect, it } from "vitest"
import { validateManifestText } from "../../../registry/src/index.js"
import { type CliIo, main } from "../src/cli.js"

const TEMPLATE = join(import.meta.dirname, "..", "..", "..", "templates", "extension")
const BLOCK_TEMPLATE = join(import.meta.dirname, "..", "..", "..", "templates", "block-starter")

function io(cwd: string) {
  const out: string[] = []
  const err: string[] = []
  const runs: string[] = []
  const value: CliIo = {
    cwd,
    log: (l) => out.push(l),
    error: (l) => err.push(l),
    run: (cmd, args, dir) => {
      runs.push(`${cmd} ${args.join(" ")} @ ${dir}`)
      return 0
    },
    templateDir: TEMPLATE,
    blockTemplateDir: BLOCK_TEMPLATE,
    gitConfig: (key) => (key === "user.name" ? "Ivan Petrov" : undefined),
  }
  return { value, out, err, runs }
}

describe("create-seomeow-extension", () => {
  it("--template block creates the blog-block starter: widget manifest, no deps, npm test only", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main(["my-blocks", "--template", "block", "--github", "ivan-p"], t.value)).toBe(0)
    const dir = join(cwd, "my-blocks")
    const manifest = readFileSync(join(dir, "extension.yaml"), "utf8")
    expect(validateManifestText(manifest).errors).toEqual([])
    const doc = parseDocument(manifest)
    expect(doc.get("id")).toBe("my-blocks")
    expect(doc.get("kind")).toBe("widget")
    expect(existsSync(join(dir, "src", "blocks", "subscribe.js"))).toBe(true)
    expect(existsSync(join(dir, ".stackblitzrc"))).toBe(true)
    expect(existsSync(join(dir, ".gitignore"))).toBe(true)
    expect(existsSync(join(dir, ".env"))).toBe(false)
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.scripts.dev).toBe("node bin/seomeow.js dev")
    expect(readFileSync(join(dir, "src", "app.js"), "utf8")).toContain('"my-blocks"')
    expect(t.runs).toEqual([`npm test @ ${dir}`])
    expect(t.out.join("\n")).toContain("npm run dev")
  })

  it("--template rejects unknown values and --from", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    expect(main(["x", "--template", "nope", "--no-install"], io(cwd).value)).toBe(2)
    expect(main(["--from", "rss", "--template", "block", "--no-install"], io(cwd).value)).toBe(2)
  })

  it("creates a ready project with zero config: valid manifest, .env with a secret, install + test", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main(["post-digest"], t.value)).toBe(0)
    const dir = join(cwd, "post-digest")
    const manifest = readFileSync(join(dir, "extension.yaml"), "utf8")
    expect(validateManifestText(manifest).errors).toEqual([])
    expect(parseDocument(manifest).get("id")).toBe("post-digest")
    expect(existsSync(join(dir, ".gitignore"))).toBe(true)
    expect(readFileSync(join(dir, ".env"), "utf8")).toMatch(/^SEOMEOW_WEBHOOK_SECRET=[0-9a-f]{48}$/m)
    expect(t.runs).toEqual([`npm install --no-audit --no-fund @ ${dir}`, `npm test @ ${dir}`])
    expect(t.out.join("\n")).toContain("[ok] extension.yaml passes the validator")
    expect(t.out.join("\n")).toContain("registry/extensions/post-digest/extension.yaml")
  })

  it("supports --no-install, a custom directory and a widget kind", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main(["my-widget", "w", "--kind", "widget", "--name", "My widget", "--no-install"], t.value)).toBe(0)
    const manifest = readFileSync(join(cwd, "w", "extension.yaml"), "utf8")
    expect(validateManifestText(manifest).errors).toEqual([])
    expect(parseDocument(manifest).get("kind")).toBe("widget")
    expect(t.runs).toEqual([])
  })

  it("--from copies a catalog extension's manifest with forked_from, a new id and the user as author", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main(["--from", "insights", "--github", "ivan-p", "--no-install"], t.value)).toBe(0)
    const dir = join(cwd, "my-insights")
    const text = readFileSync(join(dir, "extension.yaml"), "utf8")
    expect(validateManifestText(text).errors).toEqual([])
    const manifest = parseDocument(text).toJSON()
    expect(manifest).toMatchObject({
      id: "my-insights",
      name: "Аналитика, подсказки и следующие шаги (моя версия)",
      forked_from: "insights",
      kind: "service",
      author: { name: "Ivan Petrov", github: "ivan-p" },
      categories: ["analytics", "content"],
      icon: "site/assets/icons/insights.svg",
    })
    expect(manifest.scopes).toEqual(["posts:read", "channel:read", "stats:read", "webhooks"])
    expect(Object.keys(manifest.settings.properties)).toEqual(["digest_frequency", "dashboard_hints", "recommendations"])
    expect(manifest.description.ru).toContain("Короткий отчёт о том, как растёт блог")
    // forked_from sits right after author, so the PR diff reads naturally.
    const keys = Object.keys(manifest)
    expect(keys.indexOf("forked_from")).toBe(keys.indexOf("author") + 1)
    expect(t.out.join("\n")).toContain("forked_from: insights")
    expect(t.out.join("\n")).toContain("publish-your-version")
  })

  it("--from takes an explicit id, --author wins over git config, and every builtin forks into a valid manifest", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main(["rss-plus", "--from", "rss", "--author", "Anna", "--no-install"], t.value)).toBe(0)
    const rss = parseDocument(readFileSync(join(cwd, "rss-plus", "extension.yaml"), "utf8")).toJSON()
    expect(rss).toMatchObject({ id: "rss-plus", forked_from: "rss", author: { name: "Anna" } })
    expect(rss.author.github).toBeUndefined()
    for (const from of ["embed", "translate", "comments", "max-export", "sitemap"]) {
      expect(main([`f-${from}`, `out-${from}`, "--from", from, "--no-install"], t.value), from).toBe(0)
      const text = readFileSync(join(cwd, `out-${from}`, "extension.yaml"), "utf8")
      expect(validateManifestText(text).errors, from).toEqual([])
    }
  })

  it("--from rejects an unknown id, the same id and a bad GitHub login", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main(["--from", "nope", "--no-install"], t.value)).toBe(2)
    expect(t.err.join("\n")).toContain('No extension "nope" in the catalog')
    expect(main(["rss", "--from", "rss", "--no-install"], t.value)).toBe(1)
    expect(t.err.join("\n")).toContain("must differ")
    expect(existsSync(join(cwd, "rss"))).toBe(false)
    expect(main(["x-y", "--from", "rss", "--github", "bad login", "--no-install"], t.value)).toBe(2)
  })

  it("explains bad input instead of throwing", () => {
    const cwd = mkdtempSync(join(tmpdir(), "seomeow-create-"))
    const t = io(cwd)
    expect(main([], t.value)).toBe(2)
    expect(t.err.join("\n")).toContain("Missing extension id")
    expect(main(["Bad_Id"], t.value)).toBe(1)
    expect(t.err.join("\n")).toContain("invalid")
    expect(main(["ok-id", "--kind", "plugin"], t.value)).toBe(2)
  })
})
