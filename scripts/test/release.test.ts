import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
// @ts-expect-error plain ESM script without type declarations
import { atLeast, failureHint, isPublished, plan, publishArgs } from "../release/publish.mjs"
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
    // Private repository: npm refuses --provenance, so it is turned off explicitly.
    expect(publishArgs("packages/sdk", { version: "1.0.0", dryRun: false, provenance: false })).toEqual([
      "publish",
      "./packages/sdk",
      "--access",
      "public",
      "--provenance=false",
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

  const oidcEnv = { ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t" }
  const tools = { npm: "11.21.2", node: "22.21.0" }

  it("compares tool versions for trusted publishing", () => {
    expect(atLeast("11.5.1", "11.5.1")).toBe(true)
    expect(atLeast("11.21.2", "11.5.1")).toBe(true)
    expect(atLeast("12.0.0", "11.5.1")).toBe(true)
    expect(atLeast("11.5.0", "11.5.1")).toBe(false)
    expect(atLeast("10.9.8", "11.5.1")).toBe(false)
    expect(atLeast("v22.14.0", "22.14.0")).toBe(true)
    expect(atLeast("20.19.0", "22.14.0")).toBe(false)
  })

  it("publishes a tag run through OIDC without any token, with provenance in a public repository", () => {
    const p = plan({ ...oidcEnv, RELEASE_DRY_RUN: "false", REPO_PRIVATE: "false" }, tools)
    expect(p).toMatchObject({ dryRun: false, oidc: true, token: false, provenance: true, errors: [], warnings: [] })
  })

  it("stays a dry run for pull requests and untagged runs, even with OIDC and a token", () => {
    const p = plan({ ...oidcEnv, NODE_AUTH_TOKEN: "npm_x", RELEASE_DRY_RUN: "true", REPO_PRIVATE: "false" }, { npm: "10.0.0", node: "20.0.0" })
    expect(p).toMatchObject({ dryRun: true, provenance: false, errors: [], warnings: [] })
  })

  it("falls back to a dry run with a warning when there is neither OIDC nor a token", () => {
    const p = plan({ RELEASE_DRY_RUN: "false" }, tools)
    expect(p.dryRun).toBe(true)
    expect(p.warnings.join("\n")).toMatch(/id-token: write/)
  })

  it("warns about the bypass-2FA deadline when NPM_TOKEN is still set", () => {
    const p = plan({ ...oidcEnv, NODE_AUTH_TOKEN: "npm_x", RELEASE_DRY_RUN: "false", REPO_PRIVATE: "false" }, tools)
    expect(p.dryRun).toBe(false)
    expect(p.warnings.join("\n")).toMatch(/fallback.*January 2027/s)
  })

  it("publishes from a private repository without provenance, and says so", () => {
    const p = plan({ ...oidcEnv, RELEASE_DRY_RUN: "false", REPO_PRIVATE: "true" }, tools)
    expect(p).toMatchObject({ dryRun: false, provenance: false, errors: [] })
    expect(p.warnings.join("\n")).toMatch(/WITHOUT provenance/)
  })

  it("stops a real OIDC publish on npm older than 11.5.1 or Node older than 22.14", () => {
    const p = plan({ ...oidcEnv, RELEASE_DRY_RUN: "false" }, { npm: "10.9.8", node: "20.19.0" })
    expect(p.errors).toHaveLength(2)
    expect(p.errors.join("\n")).toMatch(/11\.5\.1.*22\.14/s)
  })

  it("points a failed publish at the Trusted Publisher settings with the exact values", () => {
    const hint = failureHint("@seomeow/sdk")
    expect(hint).toContain("https://www.npmjs.com/package/@seomeow/sdk/access")
    for (const value of ["seo-meow", "seomeow-open", "release.yml", "environment name empty"]) expect(hint).toContain(value)
  })

  it("the release workflow matches what the Trusted Publisher expects", () => {
    const wf = readFileSync(join(REPO_DIR, ".github/workflows/release.yml"), "utf8")
    const job = wf.slice(wf.indexOf("\n  npm:\n"), wf.indexOf("\n  image:\n"))
    expect(job).toMatch(/id-token: write/)
    expect(job).toMatch(/runs-on: ubuntu-latest/)
    expect(job).not.toMatch(/^\s*environment:/m)
    expect(job).toMatch(/node-version: 22\b/)
    expect(job).toMatch(/npm install -g npm@11\.\d+\.\d+/)
    expect(job).not.toMatch(/cache: npm/)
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

describe("bootstrap of the first publish", async () => {
  // @ts-expect-error plain ESM script without type declarations
  const mod = await import("../release/bootstrap-first-publish.mjs")
  const { BOOTSTRAP_TAG, BOOTSTRAP_VERSION, bootstrap, checkName, parseArgs, settingsUrl, stubManifest, twoFactor } = mod

  type Res = { status: number; stdout: string; stderr: string }
  const ok = (stdout = ""): Res => ({ status: 0, stdout, stderr: "" })
  const notFound: Res = { status: 1, stdout: "", stderr: "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/x" }
  const packages = [
    { dir: "packages/sdk", name: "@seomeow/sdk", license: "Apache-2.0", repository: { type: "git" }, homepage: "h" },
    { dir: "packages/create-extension", name: "create-seomeow-extension", license: "Apache-2.0", repository: { type: "git" }, homepage: "h" },
  ]

  /** npm stub: whoami, profile and view answers by the first arguments; records publish calls. */
  function fakeNpm(opts: { user?: string | null; tfa?: unknown; view?: Record<string, Res> } = {}) {
    const calls: string[][] = []
    const published: string[][] = []
    const run = (args: string[]): Res => {
      calls.push(args)
      if (args[0] === "whoami") return opts.user === null ? { status: 1, stdout: "", stderr: "ENEEDAUTH" } : ok(`${opts.user ?? "owner"}\n`)
      if (args[0] === "profile") return ok(JSON.stringify({ name: opts.user ?? "owner", tfa: opts.tfa ?? { pending: false, mode: "auth-and-writes" } }))
      if (args[0] === "view") return opts.view?.[args[1] ?? ""] ?? notFound
      throw new Error(`unexpected npm ${args.join(" ")}`)
    }
    const publish = (args: string[]) => {
      published.push(args)
      return 0
    }
    const lines: string[] = []
    const stubRoot = () => mkdtempSync(join(tmpdir(), "seomeow-bootstrap-test-"))
    return { calls, published, run, publish, lines, log: (l: string) => lines.push(l), stubRoot }
  }

  it("accepts only --yes and --help", () => {
    expect(parseArgs([])).toEqual({ yes: false, help: false })
    expect(parseArgs(["--yes"]).yes).toBe(true)
    expect(() => parseArgs(["--force"])).toThrow(/Unknown argument/)
  })

  it("tells free, yours, taken and broken names apart", () => {
    expect(checkName("create-seomeow-extension", "owner", () => notFound).state).toBe("free")
    const mine = () => ok(JSON.stringify({ name: "x", maintainers: ["owner <o@example.com>"] }))
    expect(checkName("@seomeow/sdk", "owner", mine).state).toBe("yours")
    const theirs = () => ok(JSON.stringify({ name: "x", maintainers: [{ name: "stranger", email: "s@example.com" }] }))
    expect(checkName("create-seomeow-extension", "owner", theirs)).toMatchObject({ state: "taken" })
    expect(checkName("@seomeow/sdk", "owner", () => ({ status: 1, stdout: "", stderr: "npm error code ETIMEDOUT" })).state).toBe("error")
  })

  it("reads the 2FA status", () => {
    expect(twoFactor(() => ok(JSON.stringify({ tfa: { pending: false, mode: "auth-and-writes" } })))).toBe(true)
    expect(twoFactor(() => ok(JSON.stringify({ tfa: false })))).toBe(false)
    expect(twoFactor(() => ok(JSON.stringify({ tfa: { pending: true, mode: "auth-only" } })))).toBe(false)
    expect(twoFactor(() => ({ status: 1, stdout: "", stderr: "E401" }))).toBe(null)
  })

  it("the placeholder has no code, no bin and no scripts", () => {
    const m = stubManifest({ name: "create-seomeow-extension", license: "Apache-2.0", bin: { x: "dist/index.js" }, scripts: { postinstall: "x" }, dependencies: { a: "1" } })
    expect(m.version).toBe(BOOTSTRAP_VERSION)
    expect(m.files).toEqual(["README.md"])
    expect(m).not.toHaveProperty("bin")
    expect(m).not.toHaveProperty("scripts")
    expect(m).not.toHaveProperty("dependencies")
    expect(BOOTSTRAP_VERSION).toMatch(/^0\.0\.0-/)
  })

  it("dry run by default: every npm publish carries --dry-run and the bootstrap dist-tag", () => {
    const npm = fakeNpm()
    expect(bootstrap({ packages, run: npm.run, publish: npm.publish, log: npm.log, stubRoot: npm.stubRoot })).toBe(0)
    expect(npm.published).toHaveLength(2)
    for (const args of npm.published) {
      expect(args).toContain("--dry-run")
      expect(args.slice(-3)).toEqual(["--tag", BOOTSTRAP_TAG, "--dry-run"])
      expect(args).toContain("public")
    }
    const text = npm.lines.join("\n")
    expect(text).toMatch(/DRY RUN/)
    expect(text).toContain(settingsUrl("create-seomeow-extension"))
    expect(text).toContain("https://www.npmjs.com/package/@seomeow/sdk/access")
    for (const value of ["seo-meow", "seomeow-open", "release.yml", "Environment name      (leave empty)", "2 days"]) expect(text).toContain(value)
  })

  it("--yes publishes for real, without --dry-run", () => {
    const npm = fakeNpm()
    expect(bootstrap({ yes: true, packages, run: npm.run, publish: npm.publish, log: npm.log, stubRoot: npm.stubRoot })).toBe(0)
    expect(npm.published).toHaveLength(2)
    for (const args of npm.published) expect(args).not.toContain("--dry-run")
  })

  it("--yes refuses without npm login or with 2FA off, and publishes nothing", () => {
    for (const opts of [{ user: null }, { tfa: false }]) {
      const npm = fakeNpm(opts)
      expect(bootstrap({ yes: true, packages, run: npm.run, publish: npm.publish, log: npm.log, stubRoot: npm.stubRoot })).toBe(1)
      expect(npm.published).toHaveLength(0)
    }
  })

  it("a taken name stops the run before anything is published, even the free ones", () => {
    const npm = fakeNpm({ view: { "create-seomeow-extension": ok(JSON.stringify({ name: "x", maintainers: ["stranger <s@example.com>"] })) } })
    expect(bootstrap({ yes: true, packages, run: npm.run, publish: npm.publish, log: npm.log, stubRoot: npm.stubRoot })).toBe(1)
    expect(npm.published).toHaveLength(0)
    expect(npm.lines.join("\n")).toMatch(/create-seomeow-extension: taken/)
  })

  it("a re-run skips names that already exist and are yours", () => {
    const npm = fakeNpm({ view: { "@seomeow/sdk": ok(JSON.stringify({ name: "@seomeow/sdk", maintainers: ["owner <o@example.com>"] })) } })
    expect(bootstrap({ yes: true, packages, run: npm.run, publish: npm.publish, log: npm.log, stubRoot: npm.stubRoot })).toBe(0)
    expect(npm.published).toHaveLength(1)
    expect((npm.published[0] ?? []).some((a) => a.includes("create-seomeow-extension"))).toBe(true)
  })

  it("the real packages are the ones bootstrapped", () => {
    const npm = fakeNpm()
    bootstrap({ run: npm.run, publish: npm.publish, log: npm.log, stubRoot: npm.stubRoot })
    const viewed = npm.calls.filter((c) => c[0] === "view").map((c) => c[1])
    expect(viewed).toEqual(["@seomeow/sdk", "@seomeow/embed", "@seomeow/mcp", "create-seomeow-extension"])
  })
})
