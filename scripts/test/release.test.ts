import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
// @ts-expect-error plain ESM script without type declarations
import { isPublished, publishArgs } from "../release/publish.mjs"
// @ts-expect-error plain ESM script without type declarations
import { currentVersion, PACKAGES, PLACES, REPO_DIR, readVersions, setVersion, versionFromRef } from "../release/version.mjs"

type Place = { file: string }
type Run = (args: string[]) => { status: number; stdout: string; stderr: string }

function copyPlaces(): string {
  const root = mkdtempSync(join(tmpdir(), "seomeow-version-"))
  for (const { file } of PLACES as Place[]) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    cpSync(join(REPO_DIR, file), join(root, file))
  }
  return root
}

describe("release version", () => {
  it("every place in the repository carries the same version", () => {
    const found = readVersions() as { version: string }[]
    expect(found).toHaveLength(PLACES.length)
    expect(new Set(found.map((f) => f.version)).size).toBe(1)
  })

  it("takes the version from a v-tag and the committed one elsewhere", () => {
    const committed = currentVersion()
    expect(versionFromRef("refs/tags/v1.4.2")).toEqual({ version: "1.4.2", prerelease: false, tagged: true })
    expect(versionFromRef("refs/tags/v2.0.0-rc.1")).toEqual({ version: "2.0.0-rc.1", prerelease: true, tagged: true })
    expect(versionFromRef("refs/pull/2/merge")).toEqual({ version: committed, prerelease: false, tagged: false })
    expect(() => versionFromRef("refs/tags/1.4.2")).toThrow(/not v/)
    expect(() => versionFromRef("refs/tags/vnext")).toThrow(/not v/)
  })

  it("set writes the tag version into every place, including the template's SDK range", () => {
    const root = copyPlaces()
    setVersion("3.2.1", root)
    expect(currentVersion(root)).toBe("3.2.1")
    expect(readFileSync(join(root, "templates/extension/package.json"), "utf8")).toContain('"@seomeow/sdk": "^3.2.1"')
    for (const dir of PACKAGES as string[]) {
      expect(JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")).version).toBe("3.2.1")
    }
    expect(() => setVersion("latest", root)).toThrow(/semver/)
  })
})

describe("npm publish", () => {
  const run =
    (status: number, stdout = "", stderr = ""): Run =>
    () => ({ status, stdout, stderr })

  it("tells published, unpublished and broken lookups apart", () => {
    expect(isPublished("@seomeow/sdk", "0.1.0", run(0, '"0.1.0"\n'))).toBe(true)
    expect(isPublished("@seomeow/sdk", "0.2.0", run(0, ""))).toBe(false)
    expect(isPublished("@seomeow/sdk", "0.1.0", run(1, "", "npm error code E404\n404 Not Found"))).toBe(false)
    expect(() => isPublished("@seomeow/sdk", "0.1.0", run(1, "", "npm error code ETIMEDOUT"))).toThrow(/ETIMEDOUT/)
  })

  it("publishes with provenance, dry-runs without it, sends pre-releases to next", () => {
    expect(publishArgs("packages/sdk", { version: "1.0.0", dryRun: false })).toEqual([
      "publish",
      "./packages/sdk",
      "--access",
      "public",
      "--provenance",
    ])
    expect(publishArgs("packages/mcp", { version: "1.1.0-rc.1", dryRun: true })).toEqual([
      "publish",
      "./packages/mcp",
      "--access",
      "public",
      "--tag",
      "next",
      "--dry-run",
    ])
  })

  it("every published package points at this repository (npm checks it for provenance)", () => {
    for (const dir of PACKAGES as string[]) {
      const pkg = JSON.parse(readFileSync(join(REPO_DIR, dir, "package.json"), "utf8"))
      expect(pkg.repository, dir).toEqual({ type: "git", url: "git+https://github.com/seo-meow/seomeow-open.git", directory: dir })
      expect(pkg.private, dir).toBeUndefined()
    }
  })
})

describe("embed integrity (SRI)", async () => {
  // @ts-expect-error plain ESM script without type declarations
  const { cdnUrl, integrityOf, summary } = await import("../release/embed-integrity.mjs")

  it("is the sha384 of the bytes in base64, as browsers check it", () => {
    // Known vector: sha384("") in base64.
    expect(integrityOf(Buffer.from(""))).toBe("sha384-OLBgp1GsljhM2TJ+sbHjaiH9txEUvgdDTAzHv2P24donTt6/529l+9Ua0vFImLlb")
    expect(integrityOf(Buffer.from("a"))).not.toBe(integrityOf(Buffer.from("b")))
  })

  it("prints the pinned URL and a script tag with integrity and crossorigin", () => {
    const text = summary("0.1.0", "sha384-abc")
    expect(cdnUrl("0.1.0")).toBe("https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js")
    expect(text).toContain('integrity="sha384-abc" crossorigin="anonymous"')
    expect(text).toContain("@seomeow/embed@0.1.0/dist/seomeow-embed.js")
  })
})
