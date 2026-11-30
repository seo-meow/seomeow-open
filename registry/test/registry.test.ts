import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EXTENSION_CATEGORIES, EXTENSION_KINDS, EXTENSION_SCOPES, EXTENSION_STATUSES, MANIFEST_FIELDS } from "@seomeow/sdk"
import { describe, expect, it } from "vitest"
import { buildIndex, loadRegistry, manifestSchema, validateManifest, validateManifestText } from "../src/index.js"
import { EXTENSIONS_DIR, INDEX_FILE } from "../scripts/paths.js"

const valid = {
  id: "my-ext",
  name: "My extension",
  description: { ru: "Описание расширения на русском.", en: "Extension description in English." },
  author: { name: "Dev", url: "https://example.com" },
  kind: "service",
  categories: ["seo"],
  scopes: ["posts:read", "webhooks"],
  events: ["post.changed"],
  endpoints: { webhook_url: "https://example.com/webhook" },
  repo: "https://github.com/example/my-ext",
  license: "MIT",
  status: "beta",
}

describe("validateManifest", () => {
  it("accepts a complete service manifest", () => {
    expect(validateManifest(valid)).toMatchObject({ valid: true, errors: [] })
  })

  it("reports missing required fields and bad enums readably", () => {
    const { id: _id, ...noId } = valid
    const result = validateManifest({ ...noId, status: "alpha", categories: ["social"] })
    expect(result.valid).toBe(false)
    expect(result.errors).toContain("/id: required field is missing")
    expect(result.errors).toContain("/status: must be one of stable, beta, planned")
    expect(result.errors).toContain("/categories/0: must be one of seo, geo, crossposting, analytics, content, embed")
  })

  it("rejects unknown fields and bad ids", () => {
    const result = validateManifest({ ...valid, id: "My_Ext", colour: "red" })
    expect(result.errors).toContain("/colour: unknown field")
    expect(result.errors.some((e) => e.startsWith("/id:"))).toBe(true)
  })

  it("requires an endpoint for a live service, but not for a planned one", () => {
    const { endpoints: _e, ...noEndpoints } = valid
    expect(validateManifest(noEndpoints).errors).toContain("/endpoints: required field is missing")
    expect(validateManifest({ ...noEndpoints, status: "planned" }).valid).toBe(true)
  })

  it("requires the webhooks scope when events are set", () => {
    const result = validateManifest({ ...valid, scopes: ["posts:read"] })
    expect(result.errors).toContain('/scopes: must contain "webhooks" when events are set')
  })

  it("requires https endpoints and license+repo for third-party kinds", () => {
    const { license: _l, repo: _r, ...rest } = valid
    const result = validateManifest({ ...rest, endpoints: { webhook_url: "http://example.com/hook" } })
    expect(result.errors).toContain("/license: required field is missing")
    expect(result.errors).toContain("/repo: required field is missing")
    expect(result.errors.some((e) => e.startsWith("/endpoints/webhook_url:"))).toBe(true)
  })

  it("parses YAML and reports syntax errors", () => {
    expect(validateManifestText("id: [unclosed").errors[0]).toMatch(/^YAML:/)
    expect(validateManifestText("- just\n- a list").errors).toEqual(["/: manifest must be an object (YAML mapping)"])
  })
})

describe("schema and SDK types stay in sync", () => {
  const props = manifestSchema.properties as Record<string, { enum?: string[]; items?: { enum?: string[] } }>
  it("has the same top-level fields", () => {
    expect(Object.keys(props)).toEqual([...MANIFEST_FIELDS])
  })
  it("has the same enums", () => {
    expect(props.kind?.enum).toEqual([...EXTENSION_KINDS])
    expect(props.status?.enum).toEqual([...EXTENSION_STATUSES])
    expect(props.categories?.items?.enum).toEqual([...EXTENSION_CATEGORIES])
    expect(props.scopes?.items?.enum).toEqual([...EXTENSION_SCOPES])
  })
})

describe("extension template", () => {
  it("ships a manifest that passes the validator", () => {
    const text = readFileSync(join(EXTENSIONS_DIR, "..", "..", "templates", "extension", "extension.yaml"), "utf8")
    expect(validateManifestText(text)).toMatchObject({ valid: true, errors: [] })
  })
})

describe("registry", () => {
  const { extensions, errors } = loadRegistry(EXTENSIONS_DIR)

  it("has only valid manifests", () => {
    expect(errors).toEqual([])
    expect(extensions.length).toBeGreaterThanOrEqual(12)
  })

  it("describes builtin modules honestly", () => {
    const status = Object.fromEntries(extensions.map((e) => [e.id, e.status]))
    expect(status).toMatchObject({ rss: "beta", "max-export": "stable", "custom-domain": "planned", embed: "beta" })
    expect(extensions.every((e) => e.kind === "builtin")).toBe(true)
  })

  it("has a committed index.json that matches the manifests", () => {
    const committed = JSON.parse(readFileSync(INDEX_FILE, "utf8"))
    expect(committed).toEqual(buildIndex(extensions))
  })

  it("flags a folder/id mismatch and a missing manifest", () => {
    const dir = mkdtempSync(join(tmpdir(), "seomeow-registry-"))
    mkdirSync(join(dir, "wrong-folder"))
    writeFileSync(join(dir, "wrong-folder", "extension.yaml"), JSON.stringify(valid))
    mkdirSync(join(dir, "empty"))
    const result = loadRegistry(dir)
    expect(result.extensions).toEqual([])
    expect(result.errors).toEqual([
      "empty/: missing extension.yaml",
      'wrong-folder/extension.yaml: id "my-ext" must equal the folder name "wrong-folder"',
    ])
  })
})
