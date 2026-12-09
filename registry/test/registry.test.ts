import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EXTENSION_CATEGORIES, EXTENSION_KINDS, EXTENSION_SCOPES, EXTENSION_STATUSES, MANIFEST_FIELDS } from "@seomeow/sdk"
import { describe, expect, it } from "vitest"
import { buildIndex, loadRegistry, manifestSchema, validateManifest, validateManifestText } from "../src/index.js"
import { CONTRIBUTORS_FILE, EXTENSIONS_DIR, INDEX_FILE } from "../scripts/paths.js"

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

  it("accepts a version and a changelog, and rejects a broken entry", () => {
    const entry = { version: "1.2.0", date: "2026-12-01", by: ["dev-person"], pr: "https://github.com/seo-meow/seomeow-open/pull/9", changes: { ru: ["Сделано"], en: ["Done"] } }
    expect(validateManifest({ ...valid, version: "1.2.0", changelog: [entry] }).valid).toBe(true)
    for (const bad of [{ ...entry, version: "1.2" }, { ...entry, date: "01.12.2026" }, { ...entry, by: [] }, { ...entry, changes: { ru: ["Сделано"] } }, { ...entry, pr: "https://example.com/x" }]) {
      expect(validateManifest({ ...valid, changelog: [bad] }).valid, JSON.stringify(bad)).toBe(false)
    }
  })

  it("loadRegistry: the version is the newest changelog entry, entries newest first", () => {
    const dir = mkdtempSync(join(tmpdir(), "reg-log-"))
    mkdirSync(join(dir, "x-ext"))
    const yaml = (version: string, log: string) =>
      `id: x-ext\nname: X\ndescription: { ru: "Описание расширения", en: "Extension description" }\nauthor: { name: Dev }\nkind: builtin\ncategories: [seo]\nstatus: planned\nversion: ${version}\nchangelog:\n${log}`
    const e = (v: string, d: string) => `  - { version: ${v}, date: ${d}, by: [dev], changes: { ru: ["Сделано"], en: ["Done"] } }\n`
    writeFileSync(join(dir, "x-ext", "extension.yaml"), yaml("0.2.0", e("0.2.0", "2026-12-02") + e("0.1.0", "2026-12-01")))
    expect(loadRegistry(dir).errors).toEqual([])
    writeFileSync(join(dir, "x-ext", "extension.yaml"), yaml("0.3.0", e("0.2.0", "2026-12-02")))
    expect(loadRegistry(dir).errors.join()).toContain("/version")
    writeFileSync(join(dir, "x-ext", "extension.yaml"), yaml("0.1.0", e("0.1.0", "2026-12-01") + e("0.2.0", "2026-12-02")))
    expect(loadRegistry(dir).errors.join()).toContain("/changelog/1")
  })

  it("examples: https on a real host or a marketplace demo path, titles in both languages", () => {
    const ex = (url: string) => ({ title: { ru: "Пример", en: "Example" }, url })
    const ok = { ...valid, examples: [ex("https://blog.seomeow.com/sitemap.xml"), { ...ex("demo/jobs/execselect/?v=563-cfo"), note: { ru: "Заметка", en: "A note" } }, ex("demo/book/book.pdf")] }
    expect(validateManifest(ok)).toMatchObject({ valid: true, errors: [] })
    for (const url of ["http://blog.seomeow.com/", "https://example.com/demo", "https://localhost/x", "https://blog.test/", "/demo/jobs/", "demo/../secret", "javascript:alert(1)", "ftp://x.org/a", "demo/jobs/a b", "https://", "./demo/jobs/"]) {
      expect(validateManifest({ ...valid, examples: [ex(url)] }).valid, url).toBe(false)
    }
    expect(validateManifest({ ...valid, examples: [{ title: { ru: "Только по-русски" }, url: "demo/x/" }] }).valid).toBe(false)
    expect(validateManifest({ ...valid, examples: [] }).valid).toBe(false)
    expect(validateManifest({ ...valid, examples: [{ ...ex("demo/x/"), extra: 1 }] }).valid).toBe(false)
  })

  it("accepts author.github, contributors and forked_from, and rejects bad logins", () => {
    const ok = { ...valid, author: { name: "Dev", github: "dev-person" }, contributors: ["alesharik", "A1-b"], forked_from: "rss" }
    expect(validateManifest(ok)).toMatchObject({ valid: true, errors: [] })
    const bad = validateManifest({ ...valid, author: { name: "Dev", github: "@dev" }, contributors: ["-x", "a--b", "x".repeat(40)], forked_from: "RSS" })
    expect(bad.errors.some((e) => e.startsWith("/author/github:"))).toBe(true)
    expect(bad.errors.filter((e) => e.startsWith("/contributors/")).length).toBe(3)
    expect(bad.errors.some((e) => e.startsWith("/forked_from:"))).toBe(true)
    expect(validateManifest({ ...valid, contributors: ["same", "same"] }).valid).toBe(false)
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
    expect(status).toMatchObject({ rss: "beta", "max-export": "beta", "is-ai-ready": "beta", "custom-domain": "beta", embed: "beta" })
    expect(extensions.every((e) => e.kind === "builtin")).toBe(true)
  })

  it("has a committed index.json that matches the manifests", () => {
    const committed = JSON.parse(readFileSync(INDEX_FILE, "utf8"))
    expect(committed).toEqual(buildIndex(extensions))
  })

  it("credits builtin modules to the SeoMeow team with real GitHub logins", () => {
    for (const e of extensions.filter((x) => x.kind === "builtin")) {
      expect(e.author, e.id).toMatchObject({ name: "SeoMeow", github: "seo-meow" })
      expect(Array.isArray(e.contributors), e.id).toBe(true)
      if (e.status !== "planned") expect(e.contributors?.length, `${e.id} has code, so it has contributors`).toBeGreaterThan(0)
    }
  })

  it("shows only people with real commits in seo-meow repositories: every contributors and by login is in registry/contributors.json, no bots", () => {
    // Decision 2026-12-01: outside developers are shown when they contributed through SeoMeow's own
    // repositories (this one and the extension's service in seo-meow); authors of third-party open
    // source projects the code or a template came from are not, and neither are bots.
    type Source = { repo: string; commits: number; checked: string; extensions?: string[]; note?: string }
    type Person = { login: string; team: boolean; sources: Source[] }
    const allowed = (JSON.parse(readFileSync(CONTRIBUTORS_FILE, "utf8")) as { contributors: Person[] }).contributors
    const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/
    const BOT = /\[bot\]$|^(?:dependabot|dependabot-preview|github-actions|actions-user|renovate|renovate-bot|web-flow|claude|copilot|codecov|snyk-bot|greenkeeper)$/i
    const problems: string[] = []
    const byLogin = new Map<string, Person>()
    for (const p of allowed) {
      if (!LOGIN.test(p.login)) problems.push(`contributors.json: "${p.login}" is not a GitHub login`)
      if (BOT.test(p.login)) problems.push(`contributors.json: "${p.login}" is a bot`)
      if (byLogin.has(p.login.toLowerCase())) problems.push(`contributors.json: "${p.login}" is listed twice`)
      byLogin.set(p.login.toLowerCase(), p)
      if (typeof p.team !== "boolean") problems.push(`contributors.json: ${p.login} has no team flag`)
      if (!p.sources?.length) problems.push(`contributors.json: ${p.login} has no source`)
      for (const s of p.sources ?? []) {
        if (!/^seo-meow\/[A-Za-z0-9._-]+$/.test(s.repo)) problems.push(`contributors.json: ${p.login} source ${s.repo} is not a seo-meow repository`)
        if (!Number.isInteger(s.commits) || s.commits < 1) problems.push(`contributors.json: ${p.login} ${s.repo} commits ${s.commits}`)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s.checked) || Number.isNaN(Date.parse(`${s.checked}T00:00:00Z`))) problems.push(`contributors.json: ${p.login} ${s.repo} checked "${s.checked}"`)
        if (!p.team && !s.extensions?.length) problems.push(`contributors.json: outside developer ${p.login} ${s.repo} names no extension`)
      }
    }
    const ids = new Set(extensions.map((e) => e.id))
    for (const p of allowed) for (const s of p.sources ?? []) for (const id of s.extensions ?? []) if (!ids.has(id)) problems.push(`contributors.json: ${p.login} ${s.repo} names unknown extension ${id}`)
    for (const e of extensions) {
      const used = [...(e.contributors ?? []).map((l) => ["contributors", l] as const), ...(e.changelog ?? []).flatMap((c, i) => c.by.map((l) => [`changelog/${i}/by`, l] as const))]
      for (const [where, login] of used) {
        if (BOT.test(login)) problems.push(`${e.id}: ${where} lists the bot ${login}`)
        const p = byLogin.get(login.toLowerCase())
        if (!p) {
          problems.push(`${e.id}: ${where} lists ${login}, who is not in registry/contributors.json`)
          continue
        }
        if (p.login !== login) problems.push(`${e.id}: ${where} spells ${login}, contributors.json has ${p.login}`)
        if (!p.team && !p.sources.some((s) => s.extensions?.includes(e.id))) problems.push(`${e.id}: ${where} lists outside developer ${login}, whose commits count for ${p.sources.flatMap((s) => s.extensions ?? []).join(", ")} only`)
      }
    }
    expect(problems).toEqual([])
    // The outside developers known on 2026-12-01 are credited where their commits are.
    expect(extensions.find((e) => e.id === "rss")?.contributors).toContain("P40b0s")
    expect(extensions.find((e) => e.id === "indexnow")?.contributors).toContain("ArmoredGull")
    // The bot check catches what it should.
    for (const bot of ["dependabot[bot]", "github-actions[bot]", "dependabot", "web-flow", "renovate"]) expect(BOT.test(bot), bot).toBe(true)
    expect(BOT.test("alesharik")).toBe(false)
  })

  it("every extension with code has a version and an honest update history", () => {
    // TODO: audio2text is being built by another pipeline; until its manifest gets a history it may
    // leave planned without one. Remove it from this set once it has it.
    const HISTORY_PENDING = new Set(["audio2text"])
    const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/
    const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
    const cmp = (a: string, b: string) => {
      const pa = a.split(".").map(Number)
      const pb = b.split(".").map(Number)
      for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! - pb[i]!
      return 0
    }
    const problems: string[] = []
    let checked = 0
    for (const e of extensions) {
      if (e.status === "planned") continue
      const log = e.changelog ?? []
      if (log.length === 0 && HISTORY_PENDING.has(e.id)) continue
      checked++
      if (!e.version || !SEMVER.test(e.version)) problems.push(`${e.id}: version "${e.version}" is missing or not semver`)
      if (log.length === 0) {
        problems.push(`${e.id}: changelog is empty`)
        continue
      }
      if (log[0]!.version !== e.version) problems.push(`${e.id}: the newest changelog entry ${log[0]!.version} differs from version ${e.version}`)
      log.forEach((entry, i) => {
        if (!SEMVER.test(entry.version)) problems.push(`${e.id}: changelog/${i} version "${entry.version}" is not semver`)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || Number.isNaN(Date.parse(`${entry.date}T00:00:00Z`))) problems.push(`${e.id}: changelog/${i} date "${entry.date}"`)
        if (entry.by.length === 0 || entry.by.some((login) => !LOGIN.test(login))) problems.push(`${e.id}: changelog/${i} by ${JSON.stringify(entry.by)}`)
        if (entry.changes.ru.length === 0 || entry.changes.en.length === 0) problems.push(`${e.id}: changelog/${i} has no changes in ru or en`)
        for (const text of [...entry.changes.ru, ...entry.changes.en]) if (/\u2014/.test(text)) problems.push(`${e.id}: changelog/${i} uses a long dash: ${text}`)
        if (i === 0) return
        const prev = log[i - 1]!
        if (cmp(prev.version, entry.version) <= 0) problems.push(`${e.id}: changelog/${i} ${entry.version} is not older than ${prev.version}`)
        if (prev.date < entry.date) problems.push(`${e.id}: changelog/${i} date ${entry.date} is newer than ${prev.date}`)
      })
    }
    expect(problems).toEqual([])
    expect(checked).toBeGreaterThanOrEqual(16)
  })

  it("manifest texts address nobody: they show in the marketplace (ты) and in the dashboard (вы) alike", () => {
    const ADDRESS = /(?<!\p{L})(?:ты|тебя|тебе|тобой|твой|твоя|твоё|твое|твои|твоих|твоим|твоими|твоего|твоему|твоей|твою|вы|вас|вам|вами|ваш|ваша|ваше|ваши|ваших|вашим|вашими|вашего|вашему|вашей|вашу)(?!\p{L})/iu
    const IMPERATIVE = /(?<!\p{L})(?:выбери|выберите|запусти|запустите|поставь|поставьте|включи|включите|добавь|добавьте)(?!\p{L})/iu
    const ADDRESS_EN = /\b(?:you|your|yours|yourself)\b/i
    /** Every title and description in a settings schema, Russian and English (x-en). */
    const texts = (node: unknown, out: { ru: string[]; en: string[] }, en = false): { ru: string[]; en: string[] } => {
      if (Array.isArray(node)) node.forEach((n) => texts(n, out, en))
      else if (node && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) {
          if ((key === "title" || key === "description") && typeof value === "string") (en ? out.en : out.ru).push(value)
          else texts(value, out, en || key === "x-en")
        }
      }
      return out
    }
    const problems: string[] = []
    for (const e of extensions) {
      const log = e.changelog ?? []
      const all = texts(e.settings, { ru: [e.description.ru, ...log.flatMap((c) => c.changes.ru)], en: [e.description.en, ...log.flatMap((c) => c.changes.en)] })
      for (const text of all.ru) {
        if (ADDRESS.test(text)) problems.push(`${e.id} (ru, address): ${text}`)
        if (IMPERATIVE.test(text)) problems.push(`${e.id} (ru, imperative): ${text}`)
      }
      for (const text of all.en) if (ADDRESS_EN.test(text)) problems.push(`${e.id} (en, address): ${text}`)
    }
    expect(problems).toEqual([])
    // The checks themselves catch what they should.
    expect(ADDRESS.test("Выбери посты для твоей книги")).toBe(true)
    expect(ADDRESS.test("Вы получите отчёт")).toBe(true)
    expect(ADDRESS.test("Выводы и выборка постов")).toBe(false)
    expect(IMPERATIVE.test("Запустите перевод")).toBe(true)
  })

  it("checks forked_from against the registry", () => {
    const dir = mkdtempSync(join(tmpdir(), "seomeow-registry-"))
    const write = (id: string, extra: object) => {
      mkdirSync(join(dir, id))
      writeFileSync(join(dir, id, "extension.yaml"), JSON.stringify({ ...valid, id, ...extra }))
    }
    write("base", {})
    write("good-fork", { forked_from: "base" })
    write("self-fork", { forked_from: "self-fork" })
    write("lost-fork", { forked_from: "nowhere" })
    const result = loadRegistry(dir)
    expect(result.errors).toEqual([
      'lost-fork/extension.yaml: /forked_from: no extension "nowhere" in the registry',
      "self-fork/extension.yaml: /forked_from: must name another extension, not itself",
    ])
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
