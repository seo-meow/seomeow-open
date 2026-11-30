import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseDocument } from "yaml"
import { describe, expect, it } from "vitest"
import { validateManifestText } from "../../../registry/src/index.js"
import { type CliIo, main } from "../src/cli.js"

const TEMPLATE = join(import.meta.dirname, "..", "..", "..", "templates", "extension")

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
  }
  return { value, out, err, runs }
}

describe("create-seomeow-extension", () => {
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
