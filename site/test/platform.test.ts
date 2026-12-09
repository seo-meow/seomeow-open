// @vitest-environment happy-dom
/**
 * Extension page platform features (EXTENSIONS-PROGRAM P0.3-P0.6) and the docs built into the site:
 *   - every internal link on every built page resolves to a built file or a known route;
 *   - no link to github.com/.../blob/main/* while SITE_SHOW_GITHUB_LINKS is off;
 *   - authors and contributors with GitHub avatars, forks, the feedback form, the AI-chat setup modal.
 */
import { gzipSync } from "node:zlib"
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import type { ExtensionManifest } from "@seomeow/sdk"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { INDEX_FILE } from "../../registry/scripts/paths.js"
import { DEMO_PAGES } from "../demo-pages/index.js"
import { buildSite } from "../scripts/build.js"
import { renderMarkdown, resolveLink, slugify } from "../scripts/docs.js"
import { renderCard, renderResults } from "../src/catalog.js"
import { showGithubLinks } from "../src/config.js"
import { AGENT_TOOLS, devPrompt, MAX_PROMPT_LINES, SETUP_PROMPT_MAX_LINES, setupPrompt } from "../src/devprompt.js"
import { DOCS } from "../src/docs.js"
import { LANGS } from "../src/i18n.js"
import {
  authorsBlock,
  avatarUrl,
  changelogBlock,
  DEFAULT_DEV_STATE,
  EMPTY_FILTERS,
  feedbackRequest,
  forksOf,
  type RegistryIndex,
  examplesButton,
  renderBuild,
  renderDetail,
  renderDevModalBody,
  renderHome,
  renderSetupModalBody,
  validateFeedback,
} from "../src/render.js"

const registry = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as RegistryIndex
/** The "See an example" pages built from saved public data (site/demo-pages/<id>.ts). */
const FROM_DATA = Object.keys(DEMO_PAGES)
const BLOB_MAIN = /https:\/\/github\.com\/seo-meow\/seomeow-open\/(?:blob|tree)\/main\//

const fork: ExtensionManifest = {
  id: "rss-digest",
  name: "RSS-дайджест",
  description: { ru: "Еженедельная подборка постов в RSS.", en: "A weekly digest of posts in RSS." },
  author: { name: "Анна Иванова", github: "anna-dev" },
  forked_from: "rss",
  kind: "service",
  categories: ["content"],
  scopes: ["posts:read"],
  endpoints: { webhook_url: "https://example.com/hook" },
  repo: "https://github.com/anna-dev/rss-digest",
  license: "MIT",
  status: "beta",
}
const withFork: RegistryIndex = { ...registry, count: registry.count + 1, extensions: [...registry.extensions, fork] }

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

function links(html: string): string[] {
  return [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&"))
}

const ROUTE = /^#\/(?:$|\?cat=[a-z]+$|\?search$|build$|ext\/([a-z0-9-]+)(?:\?open=(?:setup|customize))?$)/

/** Problems with one link found in `file` (inside `dist`); [] when it resolves. */
function checkLink(dist: string, file: string, href: string, ids: Set<string>): string[] {
  if (/^(?:https?:|mailto:|tel:|data:)/i.test(href)) return []
  if (href.startsWith("#")) {
    // Hash routes of the catalog (index.html) or anchors on the same page.
    if (file.endsWith(`${"/"}index.html`) && dirname(file) === dist) {
      const m = href.match(ROUTE)
      if (!m && readFileSync(file, "utf8").includes(`id="${href.slice(1)}"`)) return []
      if (!m) return [`${relative(dist, file)}: unknown route ${href}`]
      return m[1] && !ids.has(m[1]) ? [`${relative(dist, file)}: no extension ${m[1]}`] : []
    }
    const anchor = decodeURIComponent(href.slice(1))
    const html = readFileSync(file, "utf8")
    return html.includes(`id="${anchor}"`) ? [] : [`${relative(dist, file)}: no anchor ${href}`]
  }
  const [path = "", hash = ""] = href.split("#")
  const target = resolve(dirname(file), path.split("?")[0]!)
  if (!target.startsWith(dist)) return [`${relative(dist, file)}: ${href} leaves the site`]
  const real = existsSync(target) && statSync(target).isDirectory() ? join(target, "index.html") : target
  if (!existsSync(real)) return [`${relative(dist, file)}: ${href} → missing ${relative(dist, real)}`]
  if (hash && real.endsWith(".html")) {
    if (relative(dist, real) === "index.html") return ROUTE.test(`#${hash}`) ? [] : [`${relative(dist, file)}: unknown route #${hash}`]
    if (!readFileSync(real, "utf8").includes(`id="${decodeURIComponent(hash)}"`)) return [`${relative(dist, file)}: ${href} → no anchor`]
  }
  return []
}


/** Every regex metacharacter escaped, the backslash included: a version string matched literally. */
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

describe("built site: link checker", () => {
  let dist = ""
  beforeAll(async () => {
    dist = mkdtempSync(join(tmpdir(), "seomeow-links-"))
    await buildSite(dist, { quiet: true, showGithub: false })
  }, 30_000)

  it("builds every doc into dist/docs/<slug>.html, plus manifests and the schema", () => {
    for (const doc of DOCS) expect(existsSync(join(dist, "docs", `${doc.slug}.html`)), doc.slug).toBe(true)
    expect(existsSync(join(dist, "docs", "docs.js"))).toBe(true)
    for (const ext of registry.extensions) expect(existsSync(join(dist, "manifests", `${ext.id}.yaml`)), ext.id).toBe(true)
    expect(existsSync(join(dist, "schema", "extension.schema.json"))).toBe(true)
  })

  it("every marketplace demo an extension links to is in the build; ?v= names a built vacancy", () => {
    const problems: string[] = []
    let demos = 0
    for (const ext of registry.extensions) {
      for (const e of ext.examples ?? []) {
        if (/^https:\/\//.test(e.url)) continue
        demos++
        const [path, query = ""] = e.url.split("?")
        const file = join(dist, path!.endsWith("/") ? `${path}index.html` : path!)
        if (!existsSync(file)) problems.push(`${ext.id}: ${e.url} -> no ${relative(dist, file)}`)
        const v = new URLSearchParams(query).get("v")
        if (v && !existsSync(join(dist, path!, "vacancy", v, "index.html"))) problems.push(`${ext.id}: ${e.url} -> no vacancy ${v}`)
      }
    }
    expect(problems).toEqual([])
    expect(demos).toBeGreaterThanOrEqual(7)
    expect(registry.extensions.find((e) => e.id === "jobs")?.examples?.length).toBe(3)
    expect(existsSync(join(dist, "demo", "embed", "seomeow-embed.js"))).toBe(true)
  })

  it("every demo page loads the fake-door counter from the site root, and the file is there", () => {
    expect(existsSync(join(dist, "fd-demo.js"))).toBe(true)
    const pages = ["demo/insights/index.html", "demo/crosspost/index.html", "demo/comments/index.html", "demo/jobs/index.html", ...FROM_DATA.map((id) => `demo/${id}/index.html`)]
    for (const page of pages) {
      const html = readFileSync(join(dist, page), "utf8")
      const src = html.match(/<script src="([^"]*fd-demo\.js)" defer><\/script>/)?.[1]
      expect(src, page).toBeTruthy()
      expect(join(dist, dirname(page), src!), page).toBe(join(dist, "fd-demo.js"))
      expect(html.match(/fd-demo\.js/g), page).toHaveLength(1)
    }
    // The marketplace page holds the popup dialog.
    expect(readFileSync(join(dist, "index.html"), "utf8")).toMatch(/<dialog id="fd-modal"[^>]*aria-labelledby="fd-title"/)
  })

  it("the pages from saved public data: built with the fake-door counter, scripts by src only kit.js and the site's own fd-demo.js", () => {
    expect(FROM_DATA.length).toBe(8)
    for (const id of FROM_DATA) {
      const html = readFileSync(join(dist, "demo", id, "index.html"), "utf8")
      const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]!)
      expect(srcs.filter((s) => !/^(\.\.\/)+fd-demo\.js$/.test(s)), id).toEqual(["kit.js"])
      expect(srcs.filter((s) => /fd-demo\.js$/.test(s)), id).toEqual(["../../fd-demo.js"])
      expect(existsSync(join(dist, "demo", id, "kit.js")), id).toBe(true)
    }
  })

  it("the comments demo: the post with its discussion first, one connect button, the JSON-LD as a tree, the widget only as code", () => {
    expect(registry.extensions.find((e) => e.id === "comments")?.examples?.map((e) => e.url)).toEqual(["demo/comments/"])
    const html = readFileSync(join(dist, "demo", "comments", "index.html"), "utf8")
    expect(html).toContain("Другая игра")
    expect(html).toContain('class="smc-')
    expect(html).toContain('"@type":"BlogPosting"')
    expect(html).toContain('"@type":"Comment"')
    expect(html).toMatch(/<h1><em>7 комментариев из Telegram<\/em>/)
    // The first screen: the connect button comes before the post with its comments.
    expect(html.indexOf("data-connect")).toBeLessThan(html.indexOf('class="smc-discussion"'))
    expect(html.match(/<a class="btn" href="\.\.\/\.\.\/#\/ext\/comments\?open=setup"/g)).toHaveLength(2)
    expect(html).toContain("Поисковик получает все 7 комментариев")
    // The official widget is shown as code: no external script on the page.
    expect(html).toContain("data-telegram-discussion=&quot;Alexandr_Palchikov/172&quot;")
    // Only the site's own fake-door counter may load by src (same origin, see fd-demo.js).
    expect(html).not.toMatch(/<script[^>]+src="(?!(?:\.\.\/)+fd-demo\.js")/)
    expect(html).not.toMatch(/[\u2013\u2014]/)
    // Other people on the page: numbered readers only, no names, profile links or photos.
    expect(html).not.toMatch(/telesco\.pe|data-peer|<img[^>]*data:image/)
    expect(html.match(/https:\/\/t\.me\/[A-Za-z0-9_]+(?=["'?\s<])/g)?.every((u) => /Alexandr_Palchikov$/i.test(u)) ?? true).toBe(true)
    const names = [...html.matchAll(/class="smc-name">([^<]*)</g)].map((m) => m[1]!)
    expect(names.length).toBe(7)
    for (const n of names) expect(n).toMatch(/^(Читатель \d+|Aleksandr Palchikov)$/)
    const ldNames = [...html.matchAll(/"@type":"Person","name":"([^"]*)"/g)].map((m) => m[1]!)
    expect(ldNames.length).toBeGreaterThan(0)
    for (const n of ldNames) expect(n).toMatch(/^Читатель \d+$/)
  })

  it("the avatar demo: an answer from the demo blog's posts first, one connect button, every title from the service", () => {
    const html = readFileSync(join(dist, "demo", "avatar", "report.html"), "utf8")
    expect(html).toContain("Спроси канал - ответ из его постов.")
    expect(html).toContain("как продвигать блог в поиске?")
    expect(html).toContain("Продвижение блога без бюджета")
    expect(html).toContain("В постах канала ответа нет")
    expect(html).toContain("×1,65")
    expect(html).toContain("выдуманный демо-канал")
    expect(html.indexOf("data-connect")).toBeLessThan(html.indexOf("Ответа в постах нет"))
    expect(html.match(/<a class="btn" href="\.\.\/\.\.\/#\/ext\/avatar\?open=setup"/g)).toHaveLength(2)
    // The made-up blog has no real addresses: nothing on the page links to it.
    expect(html).not.toMatch(/href="https:\/\/demo-avatar/)
    // Only the site's own fake-door counter may load by src (same origin, see fd-demo.js).
    expect(html).not.toMatch(/<script[^>]+src="(?!(?:\.\.\/)+fd-demo\.js")/)
    expect(html).not.toMatch(/[\u2013\u2014]/)
  })

  it("the embed demo: the real widget first with one button, the code from docs/embed.md, the size measured", () => {
    const html = readFileSync(join(dist, "demo", "embed", "index.html"), "utf8")
    expect(html).toMatch(/<seomeow-feed channel="Alexandr_Palchikov"/)
    expect(html.indexOf("data-connect")).toBeLessThan(html.indexOf("<seomeow-feed"))
    expect(html.match(/<a class="btn" href="\.\.\/\.\.\/#\/ext\/embed\?open=setup"/g)).toHaveLength(2)
    expect(readFileSync(join(import.meta.dirname, "..", "..", "docs", "embed.md"), "utf8")).toContain("https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js")
    expect(html).toContain("cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js")
    const kb = Math.max(1, Math.round(gzipSync(readFileSync(join(dist, "demo", "embed", "seomeow-embed.js"))).length / 1024))
    expect(html).toContain(`около ${kb} КБ`)
    // Scripts with a source: the widget next to the page and the site's own fake-door counter.
    expect([...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]!).filter((s) => !/^(\.\.\/)+fd-demo\.js$/.test(s))).toEqual(["seomeow-embed.js"])
    expect(html).not.toMatch(/[\u2013\u2014]/)
  })

  it("every internal link on every built HTML page resolves", () => {
    const ids = new Set(registry.extensions.map((e) => e.id))
    const problems: string[] = []
    const pages = walk(dist).filter((f) => f.endsWith(".html"))
    expect(pages.length).toBeGreaterThan(DOCS.length)
    for (const file of pages) {
      for (const href of links(readFileSync(file, "utf8"))) problems.push(...checkLink(dist, file, href, ids))
    }
    expect(problems).toEqual([])
  })

  it("every internal link the app renders (home, every extension, build, modals) resolves from dist/index.html", () => {
    const ids = new Set(withFork.extensions.map((e) => e.id))
    const index = join(dist, "index.html")
    const problems: string[] = []
    for (const lang of LANGS) {
      const pages = [
        renderHome(withFork, lang, EMPTY_FILTERS),
        renderBuild(lang, withFork, { ...DEFAULT_DEV_STATE, extId: "rss" }),
        renderDevModalBody(withFork, lang, { ...DEFAULT_DEV_STATE, mode: "customize", extId: "rss" }),
        ...withFork.extensions.flatMap((e) => [renderDetail(withFork, e.id, lang), renderSetupModalBody(withFork, lang, { tool: "claude", extId: e.id, channel: "" })]),
      ]
      for (const html of pages) {
        for (const href of links(html)) {
          // Avatars, profiles and extension websites are external; manifests of the test fork are not built.
          if (href.includes("manifests/rss-digest.yaml")) continue
          problems.push(...checkLink(dist, index, href, ids))
        }
      }
    }
    expect([...new Set(problems)]).toEqual([])
  })

  it("no link points to github.com/.../blob/main/* while GitHub links are off", () => {
    const offenders: string[] = []
    for (const file of walk(dist).filter((f) => /\.(?:html|txt)$/.test(f))) {
      const text = readFileSync(file, "utf8")
      const found = file.endsWith(".txt") ? (text.match(/\((https:\/\/github\.com[^)]*)\)/g) ?? []) : links(text)
      for (const href of found) if (BLOB_MAIN.test(href)) offenders.push(`${relative(dist, file)}: ${href}`)
      if (file.endsWith(".html") && /href="https:\/\/github\.com\/seo-meow\/seomeow-open"/.test(text)) offenders.push(`${relative(dist, file)}: repository link`)
    }
    for (const lang of LANGS) {
      for (const ext of withFork.extensions) {
        for (const href of links(renderDetail(withFork, ext.id, lang))) if (BLOB_MAIN.test(href)) offenders.push(`${ext.id}: ${href}`)
      }
      for (const href of links(renderBuild(lang, registry))) if (BLOB_MAIN.test(href)) offenders.push(`build: ${href}`)
      for (const ext of registry.extensions) {
        for (const tool of AGENT_TOOLS) {
          const prompts = [devPrompt(lang, tool, "customize", `my-${ext.id}`, ext), setupPrompt(lang, tool, ext)]
          for (const p of prompts) if (BLOB_MAIN.test(p)) offenders.push(`prompt ${ext.id}: blob/main`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("the three links from the bug report open real pages: 15-minute guide, MCP docs, AGENTS.md", () => {
    const build = renderBuild("ru", registry)
    for (const [label, slug, heading] of [
      ["Подробный гайд «Расширение за 15 минут»", "extension-guide", "Расширение SeoMeow за 15 минут"],
      ["Документация MCP", "mcp", "MCP-сервер SeoMeow"],
      ["AGENTS.md", "agents", "AGENTS.md: how an AI agent works in seomeow-open"],
    ] as const) {
      expect(build).toContain(`<a href="docs/${slug}.html">${label}</a>`)
      const page = readFileSync(join(dist, "docs", `${slug}.html`), "utf8")
      expect(page).toContain(heading)
      expect(page).toContain('href="../styles.css?v=')
      expect(page).not.toContain("Открыть на GitHub")
    }
  })

  it("with SITE_SHOW_GITHUB_LINKS on, each doc gets one 'Open on GitHub' link to the main branch", async () => {
    expect(showGithubLinks("1")).toBe(true)
    expect(showGithubLinks("true")).toBe(true)
    expect(showGithubLinks(undefined)).toBe(false)
    expect(showGithubLinks("0")).toBe(false)
    const out = mkdtempSync(join(tmpdir(), "seomeow-links-gh-"))
    await buildSite(out, { quiet: true, showGithub: true })
    const page = readFileSync(join(out, "docs", "mcp.html"), "utf8")
    expect(page).toContain('href="https://github.com/seo-meow/seomeow-open/blob/main/docs/mcp.md"')
    expect(page).toContain("Открыть на GitHub")
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain('href="https://github.com/seo-meow/seomeow-open"')
  }, 30_000)
})

describe("docs rendering", () => {
  it("adds heading anchors, copy buttons on code, escapes raw HTML, wraps tables", () => {
    const md = "# Title\n\n## Шаг 1. Создать проект\n\n## Шаг 1. Создать проект\n\n```bash\nnpm test <x>\n```\n\n<script>alert(1)</script>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"
    const { html, title, toc } = renderMarkdown(md, "docs/x.md", "ru", false)
    expect(title).toBe("Title")
    expect(toc.map((h) => h.id)).toEqual(["шаг-1-создать-проект", "шаг-1-создать-проект-1"])
    expect(html).toContain('<a class="anchor" href="#шаг-1-создать-проект"')
    expect(html).toContain('<button type="button" class="btn btn-sm copy" data-copy')
    expect(html).toContain("npm test &lt;x&gt;")
    expect(html).not.toContain("<script>")
    expect(html).toContain('<div class="table-wrap" role="region" tabindex="0"')
    expect(slugify("MCP-сервер SeoMeow: `@seomeow/mcp`")).toBe("mcp-сервер-seomeow-seomeowmcp")
  })

  it("heading text comes from the Markdown tokens: no tag stripping, no double escaping (CodeQL js/incomplete-multi-character-sanitization, js/double-escaping)", () => {
    const md = "# A &amp; B's `<x>`\n\n## Для поисковиков: `<noscript>`\n\n## Bad <scr<script>ipt>alert(1)</script> <img src=x onerror=alert(1)>\n\n## Literal &amp;lt;\n"
    const { html, title, toc } = renderMarkdown(md, "docs/x.md", "en", false)
    expect(title).toBe("A & B's <x>")
    expect(toc[0]).toEqual({ id: "для-поисковиков-noscript", text: "Для поисковиков: <noscript>" })
    // Escaped once in the contents and in the anchor label (was "&amp;lt;noscript&amp;gt;").
    expect(html).toContain('aria-label="Link to section: Для поисковиков: &lt;noscript&gt;"')
    expect(html).not.toContain("&amp;lt;noscript")
    // Raw HTML in a heading is text: nothing in it becomes a tag.
    expect(html).not.toMatch(/<script|<img/i)
    expect(toc[1]!.text).toContain("<scr<script>ipt>")
    expect(toc[1]!.id).toMatch(/^[\p{L}\p{N}_-]+$/u)
    // One decoding pass: an entity written as text stays that entity, not its character.
    expect(toc[2]!.text).toBe("Literal &lt;")
    expect(escapeRegExp("1.0.0\\d+")).toBe("1\\.0\\.0\\\\d\\+")
  })

  it("a Mermaid block stays text (no diagram script on the site) with a note above it", () => {
    const { html } = renderMarkdown("# T\n\n```mermaid\nflowchart LR\n  a --> b\n```\n\n```bash\nnpm test\n```\n", "docs/x.md", "ru", false)
    expect(html.match(/data-mermaid-note/g)).toHaveLength(1)
    expect(html).toContain("Схема в формате Mermaid")
    expect(html).toContain("a --&gt; b")
    expect(html).not.toContain("<script")
  })

  it("rewrites links: docs to pages, site files to dist, other repository files to GitHub or plain text", () => {
    expect(resolveLink("mcp.md#tools", "docs/README.md", false)).toBe("mcp.html#tools")
    expect(resolveLink("../templates/extension/README.md", "docs/README.md", false)).toBe("extension-guide.html")
    expect(resolveLink("AGENTS.md", "README.md", false)).toBe("agents.html")
    expect(resolveLink("../site/tokens.css", "docs/design-system.md", false)).toBe("../tokens.css")
    expect(resolveLink("../site/test/design.test.ts", "docs/design-system.md", false)).toBeNull()
    expect(resolveLink("../site/test/design.test.ts", "docs/design-system.md", true)).toBe(
      "https://github.com/seo-meow/seomeow-open/blob/main/site/test/design.test.ts",
    )
    expect(resolveLink("https://example.com", "README.md", false)).toBe("https://example.com")
  })
})

describe("update history", () => {
  it("shows the latest version first with who made it, older versions folded; nothing without a history", () => {
    const comments = registry.extensions.find((e) => e.id === "comments")!
    expect(comments.version).toBe(comments.changelog?.[0]?.version)
    const html = changelogBlock(comments, "ru")
    expect(html).toContain("История обновлений")
    expect(html).toContain(`<span class="release-version">v${comments.version}</span><span class="release-pill">Последняя версия</span>`)
    expect(html).toContain('href="https://github.com/AleksandrPalchikov"')
    expect(html).toContain('src="https://github.com/AleksandrPalchikov.png?size=80"')
    expect(html).toContain("1 декабря 2026")
    expect(html).toContain("<details class=\"releases-older\"><summary>Предыдущие версии (1)</summary>")
    expect(html.indexOf(`v${comments.version}`)).toBeLessThan(html.indexOf("v0.1.0"))
    expect(changelogBlock(comments, "en")).toContain("Update history")
    // Every catalog extension has a history now; one without (a community fork) shows no block.
    const noHistory = { ...registry.extensions.find((e) => e.id === "audio2text")!, id: "community-no-history", version: undefined, changelog: undefined }
    expect(changelogBlock(noHistory, "ru")).toBe("")
    expect(renderDetail(registry, "comments", "ru")).toContain('class="panel changelog"')
    expect(renderDetail(registry, "comments", "ru")).toMatch(new RegExp(`<a class="pill pill-version" href="[^"]*comments" data-changelog-jump title="История обновлений">v${escapeRegExp(comments.version!)}</a>`))
    expect(renderDetail({ ...registry, extensions: [...registry.extensions, noHistory] }, "community-no-history", "ru")).not.toContain("data-changelog-jump")
  })

  it("escapes changelog text and drops a PR link that is not https", () => {
    const html = changelogBlock(
      { ...fork, version: "1.0.0", changelog: [{ version: "1.0.0", date: "2026-12-01", by: ["anna-dev", "-bad"], pr: "javascript:alert(1)", changes: { ru: ["<b>x</b>"], en: ["x"] } }] },
      "ru",
    )
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("github.com/-bad")
  })
})

describe("authors and contributors (P0.4)", () => {
  it("builtins say 'SeoMeow team' and list contributors with lazy GitHub avatars over a monogram", () => {
    const html = authorsBlock(registry.extensions.find((e) => e.id === "rss")!, "ru")
    expect(html).toContain("Команда SeoMeow")
    expect(html).toContain("Контрибьюторы")
    for (const login of ["P40b0s", "alesharik", "AleksandrPalchikov", "AlexanderAbramovPav"]) {
      expect(html).toContain(`href="https://github.com/${login}"`)
      expect(html).toContain(`src="https://github.com/${login}.png?size=80"`)
    }
    expect(html).toMatch(/<img src="https:\/\/github\.com\/seo-meow\.png\?size=80" alt="" width="48" height="48" loading="lazy"/)
    expect(html).toContain('<span class="avatar-mono" aria-hidden="true">')
    expect(html).toContain("Стань автором")
    expect(html).toContain('href="docs/publish-your-version.html"')
  })

  it("planned builtins without code invite the first contributor; community authors show their own name", () => {
    // Every builtin has code and a contributor now; a builtin without one invites the first.
    expect(authorsBlock({ ...registry.extensions.find((e) => e.id === "audio2text")!, contributors: [] }, "ru")).toContain("Пока никого")
    const html = authorsBlock(fork, "en")
    expect(html).toContain("Анна Иванова")
    expect(html).toContain("github.com/anna-dev")
    expect(html).toContain("<span class=\"avatar-mono\" aria-hidden=\"true\">АИ</span>")
    expect(avatarUrl("bad login")).toBeNull()
    expect(avatarUrl("ok-login")).toBe("https://github.com/ok-login.png?size=80")
  })

  it("every extension page has the authors block, the connect button, customize, forks and feedback", () => {
    for (const lang of LANGS) {
      for (const ext of registry.extensions) {
        const html = renderDetail(registry, ext.id, lang)
        expect(html, ext.id).toContain('aria-labelledby="authors-title"')
        expect(html, ext.id).toContain("data-connect-jump")
        expect(html, ext.id).toContain('id="connect"')
        expect(html, ext.id).toContain(`data-dev-open="customize" data-dev-ext="${ext.id}"`)
        expect(html, ext.id).toContain('aria-labelledby="forks-title"')
        expect(html, ext.id).toContain(`data-feedback-form data-ext="${ext.id}"`)
      }
    }
  })
})

describe("forks (P0.6)", () => {
  it("a fork shows 'fork of <name>' and the original lists it under community versions", () => {
    expect(forksOf(withFork, "rss").map((e) => e.id)).toEqual(["rss-digest"])
    const page = renderDetail(withFork, "rss-digest", "ru")
    expect(page).toContain('форк от <a href="#/ext/rss">RSS</a>')
    const original = renderDetail(withFork, "rss", "ru")
    expect(original).toContain("Версии от сообщества")
    expect(original).toContain('<a class="fork-item" href="#/ext/rss-digest">')
    expect(original).toContain("Анна Иванова")
    expect(renderDetail(registry, "rss", "ru")).toContain("Своих версий пока нет")
    expect(renderCard(fork, "ru")).toContain('<span class="pill pill-fork" title="форк от rss">форк</span>')
    // Community extensions are reviewed before they enter the catalog.
    expect(renderCard(fork, "ru")).toContain("проверено командой SeoMeow")
  })

  it("the customize prompt starts from the catalog manifest with --from and links the release guide", () => {
    const rss = registry.extensions.find((e) => e.id === "rss")!
    const prompt = devPrompt("ru", "claude", "customize", "my-rss", rss)
    expect(prompt).toContain('from_id "rss"')
    expect(prompt).toContain("npx create-seomeow-extension my-rss --from rss")
    expect(prompt).toContain("/docs/publish-your-version.html")
    const modal = renderDevModalBody(registry, "ru", { ...DEFAULT_DEV_STATE, mode: "customize", extId: "rss" })
    expect(modal).toContain("npx create-seomeow-extension my-rss --from rss")
  })

  it("the customize prompt also links the extension's own doc when it has one, still within 12 lines", () => {
    for (const id of ["embed", "rss"]) {
      const ext = registry.extensions.find((e) => e.id === id)!
      for (const lang of LANGS) {
        const prompt = devPrompt(lang, "claude", "customize", `my-${id}`, ext)
        expect(prompt).toContain(`/docs/extension-${id}.html`)
        expect(prompt.split("\n").length).toBeLessThanOrEqual(MAX_PROMPT_LINES)
      }
    }
    const comments = registry.extensions.find((e) => e.id === "comments")!
    expect(devPrompt("ru", "claude", "customize", "my-comments", comments)).toContain("/docs/extension-comments.html")
    const siteSync = registry.extensions.find((e) => e.id === "site-sync")!
    expect(devPrompt("ru", "claude", "customize", "my-site-sync", siteSync)).toContain("/docs/extension-site-sync.html")
    const customDomain = registry.extensions.find((e) => e.id === "custom-domain")!
    expect(devPrompt("ru", "claude", "customize", "my-custom-domain", customDomain)).toContain("/docs/extension-custom-domain.html")
    const translate = registry.extensions.find((e) => e.id === "translate")!
    expect(devPrompt("ru", "claude", "customize", "my-translate", translate)).toContain("/docs/extension-translate.html")
    const book = registry.extensions.find((e) => e.id === "book")!
    expect(devPrompt("ru", "claude", "customize", "my-book", book)).toContain("/docs/extension-book.html")
    const avatar = registry.extensions.find((e) => e.id === "avatar")!
    expect(devPrompt("ru", "claude", "customize", "my-avatar", avatar)).toContain("/docs/extension-avatar.html")
    const audio2text = registry.extensions.find((e) => e.id === "audio2text")!
    expect(devPrompt("ru", "claude", "customize", "my-audio2text", audio2text)).toContain("/docs/extension-audio2text.html")
    // Every catalog extension has a doc now; an extension without one (a community fork) gets no doc link.
    const undocumented = { ...audio2text, id: "community-audio2text" }
    expect(devPrompt("ru", "claude", "customize", "my-fork", undocumented)).not.toContain("/docs/extension-")
  })
})

describe("extension docs (docs/extensions/<id>.md)", () => {
  const docsDir = resolve(dirname(INDEX_FILE), "..", "docs", "extensions")
  // README.md is the index of all extensions, not the doc of one.
  const files = readdirSync(docsDir).filter((f) => f.endsWith(".md") && f !== "README.md")

  it("every extension doc is built into the site and belongs to a catalog extension", () => {
    expect(files.sort()).toEqual(expect.arrayContaining(["ai-alt.md", "embed.md", "indexnow.md", "insights.md", "is-ai-ready.md", "max-export.md", "rss.md", "youtube-transcript.md", "sitemap.md", "llms-txt.md", "ads-erid.md", "comments.md", "site-sync.md", "custom-domain.md", "translate.md", "book.md", "avatar.md", "audio2text.md"]))
    for (const file of files) {
      const id = file.replace(/\.md$/, "")
      expect(registry.extensions.some((e) => e.id === id), id).toBe(true)
      expect(DOCS.find((d) => d.source === `docs/extensions/${file}`)?.slug, id).toBe(`extension-${id}`)
    }
  })

  it("each doc has the summary block, a Mermaid diagram and the sections an outside developer needs", () => {
    for (const file of files) {
      const text = readFileSync(join(docsDir, file), "utf8")
      for (const part of ["> **Что:**", "> **Дата:**", "> **Главное:**", "```mermaid", "## Статус", "## Архитектура", "## Где живёт код", "## Манифест", "## Включение, выключение, повторное включение", "## Как сделать свою версию", "--from", "## Как проверить локально", "## Безопасность", "## Дорожная карта", "## Задачи для контрибьюторов", "Готово, когда:"]) {
        expect(text, `${file}: ${part}`).toContain(part)
      }
    }
  })

  it("the extension page links its doc (developer block and next to 'Customize'); others do not", () => {
    for (const id of ["embed", "rss", "indexnow", "youtube-transcript", "ai-alt", "insights", "max-export", "is-ai-ready", "sitemap", "llms-txt", "ads-erid", "comments", "site-sync", "custom-domain", "translate", "book", "avatar", "audio2text", "jobs"]) {
      for (const lang of LANGS) {
        const html = renderDetail(registry, id, lang)
        expect(html).toContain(`<a class="btn" href="docs/extension-${id}.html" data-ext-doc>`)
        expect(html).toContain(`<a href="docs/extension-${id}.html">docs/extensions/${id}.md</a>`)
      }
    }
    // Every catalog extension has its doc; an extension without one (a community fork) gets no doc button.
    for (const ext of registry.extensions) expect(files, ext.id).toContain(`${ext.id}.md`)
    const fork = { ...registry.extensions.find((e) => e.id === "audio2text")!, id: "community-audio2text" }
    const withFork = { ...registry, extensions: [...registry.extensions, fork] }
    expect(renderDetail(withFork, "community-audio2text", "ru")).not.toContain("data-ext-doc")
  })

  it("the index docs/extensions/README.md lists every catalog extension with its status and a link to its doc", () => {
    const index = readFileSync(join(docsDir, "README.md"), "utf8")
    for (const part of ["> **Что:**", "> **Дата:**", "> **Главное:**", "](../oss/START-HERE.md)"]) expect(index, part).toContain(part)
    const rows = index.split("\n").filter((l) => l.startsWith("| `"))
    expect(rows.length).toBe(registry.extensions.length)
    for (const ext of registry.extensions) {
      const row = rows.find((r) => r.startsWith(`| \`${ext.id}\``))
      expect(row, ext.id).toBeDefined()
      expect(row, ext.id).toContain(`](${ext.id}.md)`)
      // The status column starts with the manifest status (a note like "платное" may follow).
      expect(row!.split("|")[3]!.trim().startsWith(ext.status), `${ext.id}: ${ext.status}`).toBe(true)
      // The task count matches the doc's "Задачи для контрибьюторов".
      const doc = readFileSync(join(docsDir, `${ext.id}.md`), "utf8")
      const tasks = (doc.split("## Задачи для контрибьюторов")[1] ?? "").split(/\n## /)[0]!.split("Готово, когда:").length - 1
      expect(row!.trim().replace(/\|$/, "").split("|").pop()!.trim(), `${ext.id} tasks`).toBe(String(tasks))
    }
    // The built page links every extension doc.
    const html = renderMarkdown(index, "docs/extensions/README.md", "ru", false).html
    for (const ext of registry.extensions) expect(html, ext.id).toContain(`href="extension-${ext.id}.html"`)
    expect(html).toContain('href="start-here.html"')
  })

  it("START-HERE is built, says honestly what is not live yet, and links the index, MCP, AGENTS.md and the release guide", () => {
    const text = readFileSync(resolve(docsDir, "..", "oss", "START-HERE.md"), "utf8")
    for (const part of ["> **Что:**", "> **Дата:**", "> **Главное:**", "```mermaid", "git commit -s", "npm run check:emoji", "--from", "Claude Code", "Cursor", "Codex", "«Проверено»", "не опубликованы", "site/tokens.css"]) {
      expect(text, part).toContain(part)
    }
    const html = renderMarkdown(text, "docs/oss/START-HERE.md", "ru", false).html
    for (const slug of ["extensions", "mcp", "agents", "publish-your-version", "extension-guide", "create-extension", "contributing", "design-system", "security", "index"]) {
      expect(html, slug).toContain(`href="${slug}.html"`)
    }
  })

  it("the status counts in the extensions index and START-HERE come from the manifests, and nothing says the repository is private", () => {
    const count = (status: string) => registry.extensions.filter((e) => e.status === status).length
    const line = `Статусы в каталоге: stable ${count("stable")}, beta ${count("beta")}, planned ${count("planned")}`
    const index = readFileSync(join(docsDir, "README.md"), "utf8")
    const start = readFileSync(resolve(docsDir, "..", "oss", "START-HERE.md"), "utf8")
    expect(index).toContain(line)
    expect(start).toContain(line)
    expect(index).toContain(`список всех ${registry.extensions.length} расширений`)
    expect(index).toContain(`English summary: ${registry.extensions.length} extensions.`)
    expect(index).toContain(`${count("beta")} are beta`)
    expect(index).toContain(`${count("planned")} are planned`)
    const agents = readFileSync(resolve(docsDir, "..", "..", "AGENTS.md"), "utf8")
    for (const [name, text] of [["START-HERE", start], ["AGENTS.md", agents], ["extensions index", index]] as const) {
      expect(text, name).not.toMatch(/закрытый до первого релиза|private until release/i)
    }
  })

  it("AGENTS.md and the build page point to START-HERE and the extensions index", () => {
    const agents = readFileSync(resolve(docsDir, "..", "..", "AGENTS.md"), "utf8")
    expect(agents).toContain("(docs/oss/START-HERE.md)")
    expect(agents).toContain("(docs/extensions/README.md)")
    for (const lang of LANGS) {
      const build = renderBuild(lang, registry)
      expect(build).toContain('href="docs/start-here.html"')
      expect(build).toContain('href="docs/extensions.html"')
    }
  })

  it("comments doc: beta with what runs today, how to run it, the product spec, Comment inside BlogPosting, no trace when off", () => {
    const text = readFileSync(join(docsDir, "comments.md"), "utf8")
    expect(text).toContain("Статус: beta")
    expect(text).toContain("## Что работает сегодня")
    for (const cmd of ["npm run enable", "npm run demo", "npm run serve", "npm run disable", "--source fixture"]) expect(text, cmd).toContain(cmd)
    expect(text).toContain("Ни в одном блоге SeoMeow не включено")
    for (const part of ["## Архитектура рабочего минимума", "## Статус по частям", "## Модель данных", "## API и события", "## Правила вывода", "## Приёмочные тесты", "## Риски и открытые вопросы", "### Декомпозиция для команды", "## Задачи для контрибьюторов"]) {
      expect(text, part).toContain(part)
    }
    for (const tl of ["linked_chat_id", "messages.getReplies", "messageReplies"]) expect(text).toContain(tl)
    expect(text).toContain("schema.org `Comment` внутри `BlogPosting`")
    expect(text).not.toMatch(/"@type": "DiscussionForumPosting"/)
    expect(text).toContain("Следа на блоге при выключении нет")
    // What was checked where, and what was not, is said plainly.
    expect(text).toContain("на `next dev --turbopack` страница не гидрируется вовсе")
    expect(text).toContain("Не проверено: стенд с настоящим backend (за командой)")
    expect(text).toContain("npm run cli -- post 10 --source fixture")
    expect(text).toContain("наружу не уходит ни один запрос")
  })

  it("site-sync doc: beta with what runs today, how to run it, the product spec, keep by default, ownership before canonical, no trace when off", () => {
    const text = readFileSync(join(docsDir, "site-sync.md"), "utf8")
    expect(text).toContain("Статус: beta")
    expect(text).toContain("## Что работает сегодня")
    for (const cmd of ["npm run enable", "npm run demo", "npm run sync", "npm run watch", "npm run disable", "--source fixture", "npm run test:wordpress", "verify check", "npm run cli -- plan"]) expect(text, cmd).toContain(cmd)
    expect(text).toContain("Ни в одном блоге SeoMeow не включено")
    for (const part of ["## Архитектура рабочего минимума", "## Статус по частям", "## Модель данных", "## API и события", "## Правила индексации", "## Подтверждение домена", "## Состояния интерфейса", "## Приёмочные тесты", "## Риски и открытые вопросы", "### Декомпозиция для команды", "## Задачи для контрибьюторов"]) {
      expect(text, part).toContain(part)
    }
    // What works today is named with the real endpoints and SDK calls; the WordPress check is said plainly.
    for (const today of ["/api/v1/posts/{slug}", "listPosts", "getPost", "verifyWebhookSignature", "Idempotency-Key"]) expect(text).toContain(today)
    expect(text).toContain("настоящий WordPress 6 на PHP 8.3 и MariaDB 11 в Docker")
    expect(text).toContain("блог не ставит canonical и 301 на сайт владельца")
    // keep is the default; canonical and redirect only after the domain check and a 200 from the post page.
    expect(text).toContain("По умолчанию режим `keep`")
    expect(text).toContain("_seomeow-verify.")
    expect(text).toContain("seomeow-site-verification")
    // IndexNow cannot submit another host's URLs without its key file; Tilda has no page API.
    expect(text).toContain("IndexNow SeoMeow не может отправлять адреса чужого домена")
    expect(text).toContain("у Tilda нет API для создания страниц")
    // SSRF rules for the URLs the owner types in.
    for (const net of ["169.254.169.254", "fc00::/7", "DNS rebinding"]) expect(text).toContain(net)
    expect(text).toContain("Следа на блоге при выключении нет")
    expect(text).not.toContain("Кода расширения нет ни в одном репозитории")
  })

  it("custom-domain doc: beta, what runs today with commands, the edge configs, checks bound to the channel, no trace when off", () => {
    const text = readFileSync(join(docsDir, "custom-domain.md"), "utf8")
    expect(text).toContain("Статус: beta")
    expect(text).not.toContain("Кода расширения нет ни в одном репозитории")
    for (const part of ["## Что работает сегодня", "## Модель данных", "## API и события", "## Проверка домена", "## TLS и край сети", "## Индексация и адреса", "## Состояния интерфейса", "## Приёмочные тесты", "## Риски и открытые вопросы", "### Декомпозиция для команды", "## Задачи для контрибьюторов"]) {
      expect(text, part).toContain(part)
    }
    // The commands a person runs today, and what the live runs showed.
    for (const cmd of ["npm run demo", "npm run demo -- --source fixture", "sh edge/caddy-e2e.sh", "sh edge/traefik-e2e.sh", "npm run check", "npm run edge -- caddy", "GET /ask?domain=", "GET /edge/traefik"]) expect(text, cmd).toContain(cmd)
    for (const fact of ["TRAEFIK DEFAULT CERT", "edge_default_cert", "findInfoByDomain", "60405ae", "seo-meow/dns", "в архиве"]) expect(text, fact).toContain(fact)
    // The check binds the domain to this very channel; certificates only for live domains; apex through TXT.
    expect(text).toContain("ровно на `<поддомен канала>.seomeow.com`")
    expect(text).toContain("Сертификат выпускается только для живого домена")
    expect(text).toContain("RFC 1034")
    expect(text).toContain("_seomeow-verify")
    // Honest about what is not done: SeoMeow's edge and canonical on the domain.
    expect(text).toContain("На краю сети SeoMeow не включено")
    expect(text).toContain("canonical, sitemap и JSON-LD называют поддомен")
    expect(text).toContain("без `includeSubDomains`")
    expect(text).toContain("Следа при выключении нет")
    expect(text).toContain("mermaid")
  })

  it("translate doc: beta, what runs today with commands, the live check, the team's next step, hreflang in head for both engines, no trace when off", () => {
    const text = readFileSync(join(docsDir, "translate.md"), "utf8")
    expect(text).toContain("Статус: beta")
    for (const part of ["## Что работает сегодня", "## Архитектура", "## Как это встроить в блог (следующий шаг команды)", "## Что переводится", "## Модель данных", "## API и события", "## Адреса, hreflang, карты сайта, llms.txt", "## Качество, объём и цена", "## Приёмочные тесты", "## Безопасность", "## Риски и открытые вопросы", "### Декомпозиция для команды", "## Задачи для контрибьюторов"]) {
      expect(text, part).toContain(part)
    }
    // Commands a person runs today, and the honest live result.
    for (const cmd of ["npm run demo -- --source fixture", "npm run estimate -- --blog", "npm run translate -- --blog", "npm run serve", "sync -- --blog", "npm run disable", "OPENAI_BASE_URL=http://127.0.0.1:1234/v1", "ANTHROPIC_API_KEY"]) expect(text, cmd).toContain(cmd)
    expect(text).toContain("Gemma 3 12B")
    expect(text).toContain("13 строками вместо 15")
    expect(text).toContain("С ключом OpenAI и Anthropic вживую не запускали")
    expect(text).toContain("адресов `/en/` нет")
    // What exists in the private code, named by the real files.
    for (const today of ["PostDescriptionService", "siteMetadata.js", "`ru_RU`", "post-changed", "lib/thinPost.ts"]) expect(text).toContain(today)
    // Sources: both engines, the llms.txt subpath rule, Google's spam policy on automated translation.
    expect(text).toContain("Each language version must list itself as well as all other language versions")
    expect(text).toContain("Яндекс больше не поддерживает файл Sitemap для языковых версий")
    expect(text).toContain("/<язык>/llms.txt")
    expect(text).toContain("where little value is provided to users")
    expect(text).toContain("Перевод меняет только листья `Text`")
    expect(text).toContain("122 x 1568 x 3 = 574 тысячи")
    expect(text).toContain("Следа при выключении нет")
    expect(text).toContain("mermaid")
    expect(text).not.toMatch(/[\u2014\u2013]/)
  })

  it("book doc: what runs today with commands, the live run, ads left out, forwards named, EPUB rules quoted, no trace when off", () => {
    const text = readFileSync(join(docsDir, "book.md"), "utf8")
    expect(text).toContain("Статус: beta")
    for (const part of ["## Что работает сегодня", "## Что попадает в книгу", "## Главы и редактура", "## Обложка и форматы", "### Модель данных и API для встроенного", "## Приёмочные тесты", "## Безопасность", "## Риски и открытые вопросы", "### Декомпозиция для команды", "## Задачи для контрибьюторов"]) {
      expect(text, part).toContain(part)
    }
    // Commands a person can run today, and the live run with its numbers.
    for (const cmd of ["cd extensions/book", "npm run demo", "npm run enable", "npm run estimate -- --blog", "npm run build -- --blog", "--confirm", "SEOMEOW_BOOK_EPUBCHECK"]) expect(text).toContain(cmd)
    expect(text).toContain("122 поста, 9 глав, 38 картинок")
    expect(text).toContain("No errors or warnings detected")
    expect(text).toContain("Gemma 3 12B")
    // What exists today, named by the real code.
    for (const today of ["extensions/book/src/select.ts", "/posts/search", "USER_ADS", "TERMS_VIOLATION", "forward_origin", "TgMessageImportService", "PostDescriptionService", "alesharik-file-storage", "lib/extensions/render/book.ts"]) expect(text).toContain(today)
    // EPUB 3.3 quoted; the print engine never touches the network.
    expect(text).toContain("EPUB creators MUST NOT compress or encrypt the mimetype file")
    expect(text).toContain("the de facto EPUB conformance checker used by the publishing industry")
    expect(text).toContain("Вёрстка без сети")
    expect(text).toContain("| B7 |")
    expect(text).toContain("До B1 не исключаются")
    expect(text).toContain("Следа при выключении нет")
    expect(text).toContain("С ключом OpenAI и Anthropic вживую не запускали")
    expect(text).toContain("mermaid")
    expect(text).not.toMatch(/[\u2014\u2013]/)
  })

  it("avatar doc: beta with a working open service, commands to run, live evidence, honest limits, the built-in plan and contributor tasks", () => {
    const text = readFileSync(join(docsDir, "avatar.md"), "utf8")
    expect(text).toContain("Статус: beta")
    for (const part of ["## Что работает сегодня", "### Проверено на живом блоге (01.12.2026)", "## Архитектура: открытый сервис", "### Что пока грубо (честно)", "## Модель данных", "## API и события", "## Приёмочные тесты", "## Безопасность", "### Открытый сервис (проверено тестами)", "## Риски и открытые вопросы", "### Декомпозиция для команды", "## Задачи для контрибьюторов"]) {
      expect(text, part).toContain(part)
    }
    // Commands a person can run today.
    for (const cmd of ["npm run enable", "npm run index -- --blog <канал>.seomeow.com", 'npm run ask -- "', "npm run report -- --views telegram", "npm run serve", "npm run demo", "SEOMEOW_MCP_AVATAR=1", "avatar_find_posts", "avatar_channel_report"]) expect(text, cmd).toContain(cmd)
    // The code it describes exists.
    for (const f of ["corpus.ts", "rank.ts", "answer.ts", "verify.ts", "report.ts", "views.ts", "server.ts", "providers.ts", "state.ts", "fixtures.ts"]) expect(existsSync(join(docsDir, "..", "..", "extensions", "avatar", "src", f)), f).toBe(true)
    expect(existsSync(join(docsDir, "..", "..", "packages", "mcp", "src", "avatar.ts"))).toBe(true)
    // What exists in the core for the built-in, named by the real code, stays.
    for (const today of ["PostSearchRepository", "websearch_to_tsquery", "posts_search", "ts_rank_cd", "PostDescriptionService", "PostModerationType", "USER_ADS", "ChannelAuthentication", "dailyViewsStore", "lib/extensions/render/avatar.ts", "groupForChannel"]) expect(text).toContain(today)
    // Honest limits and evidence.
    expect(text).toContain("Поиск по словам: синонимы и пересказ не находит")
    expect(text).toContain("5 ответов отклонены из-за неточных цитат")
    expect(text).toContain("от лица автора читателям аватар не отвечает никогда")
    expect(text).toContain("модель не вызывается")
    expect(text).toContain("| V6 |")
    expect(text).not.toContain("| V7 |")
    expect(text).toContain("тест фиксирует риск 8")
    expect(text).toContain("tgDeletedAt")
    expect(text).toContain("решения команды о персональных данных комментаторов")
    expect(text).not.toContain("Кода расширения нет ни в одном репозитории")
    expect(text).not.toMatch(/[—–]/)
  })

  it("audio2text doc: beta with the open service, commands to run, the live run, findings, team steps and contributor tasks", () => {
    const text = readFileSync(join(docsDir, "audio2text.md"), "utf8")
    expect(text).toContain("## Статус: beta")
    expect(text).toContain("## Что работает сегодня")
    for (const cmd of ["npm run demo", "npm run enable -- --blog", "npm run scan -- --limit", "npm run transcribe -- --limit", "set transcribe_archive true", "npm run cli -- hide <slug>", "npm run disable", "npx vitest run extensions/audio2text"]) expect(text, cmd).toContain(cmd)
    // 0.1.1: the blog is saved once, no default channel, a paid remote engine only explicitly, the archive boundary.
    for (const part of ["Блога по умолчанию нет", "SEOMEOW_AUDIO2TEXT_PROVIDER=openai", "Платный внешний движок сам не выбирается никогда", "Граница архива - момент первого включения"]) expect(text, part).toContain(part)
    // Engines and where the recording goes.
    for (const part of ["SEOMEOW_AUDIO2TEXT_WHISPER_MODEL", "OPENAI_BASE_URL", "OPENAI_API_KEY", "whisper-server", "-l auto", "не покидает компьютер"]) expect(text, part).toContain(part)
    // How recordings are found through public surfaces only.
    expect(text).toContain('`{"id":"192","type":"ImageResource"}`')
    expect(text).toContain("`Range: bytes=0-0`")
    // The live run and its findings.
    expect(text).toContain("### Проверено вживую 01.12.2026")
    expect(text).toContain("расшифровано 7 общей длиной 10,96 мин")
    expect(text).toContain("«Good morning. ...»")
    expect(text).toContain("«шиз» + «отеория»")
    expect(text).toContain("«Thank you.»")
    // Honest limits and owners.
    expect(text).toContain("В самом блоге блока пока нет")
    expect(text).toContain("облачный ключ OpenAI не проверялся")
    for (const v of ["V1:", "V2:", "V3:", "V4:"]) expect(text, v).toContain(v)
    expect(text).toContain("Абрамов, Арсеньев (ключ, инфра)")
    expect(text).toContain("Независимого ревью безопасности этого сервиса не было")
    expect(text).toContain("8. **Вставка на свой сайт.**")
    expect(text).not.toContain("Кода расширения нет ни в одном репозитории")
    expect(text).not.toMatch(/[\u2014\u2013]/)
  })

  it("youtube-transcript doc: off leaves the AI description alone, the state read has its own transaction, both renderings listed", () => {
    const text = readFileSync(join(docsDir, "youtube-transcript.md"), "utf8")
    // backend#37 1daf023: readiness for the AI description no longer reads the switch (no AI wave over old posts)
    expect(text).not.toContain("описание поста (ИИ) не ждёт")
    expect(text).not.toContain("описание поста не ждёт")
    expect(text).toContain("выключение не запускает генерацию заголовков, описаний и тегов у старых постов")
    // isOn reads in REQUIRES_NEW, so a failed read does not make the caller's commit throw
    expect(text).toContain("REQUIRES_NEW")
    expect(text).toContain("UnexpectedRollbackException")
    expect(text).toContain("TranscriptDetails.tsx")
    expect(text).toContain("Выключено - то же, но `\"transcript\": null` и `\"content\": null`")
  })
})

describe("set up with your AI chat (P0.5)", () => {
  it("the prompt stays within its line limit, names this extension, and keeps the read-only MCP tools as an optional last line", () => {
    for (const lang of LANGS) {
      for (const tool of AGENT_TOOLS) {
        for (const ext of registry.extensions) {
          for (const channel of ["", "Alexandr_Palchikov"]) {
            const p = setupPrompt(lang, tool, ext, channel)
            expect(p.split("\n").length, `${ext.id}/${tool}`).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
            expect(p).toContain(`/#/ext/${ext.id}`)
            expect(p).toContain(`get_extension_setup (id "${ext.id}"`)
            expect(p.split("\n").at(-1)!.includes("get_extension_setup") || p.split("\n").at(-2)!.includes("get_extension_setup"), ext.id).toBe(true)
            expect(p.includes("draft_extension_settings"), ext.id).toBe(Boolean(ext.settings))
          }
        }
      }
    }
    const p = setupPrompt("ru", "claude", registry.extensions.find((e) => e.id === "translate")!, "Alexandr_Palchikov")
    expect(p).toContain("https://alexandr-palchikov.seomeow.com/dashboard/extensions")
    expect(p).toContain('channel "Alexandr_Palchikov"')
  })

  it("a planned extension: the prompt says it cannot be turned on yet, prepares settings for launch day, never 'check it works'", () => {
    // audio2text was the last planned extension; a planned copy of it stands in.
    const plannedOnes = [...registry.extensions.filter((e) => e.status === "planned"), { ...registry.extensions.find((e) => e.id === "audio2text")!, id: "planned-sample", status: "planned" as const }]
    for (const ext of plannedOnes) {
      for (const lang of LANGS) {
        const p = setupPrompt(lang, "claude", ext, "Alexandr_Palchikov")
        expect(p, ext.id).toContain(lang === "ru" ? "включить его пока нельзя" : "it cannot be turned on yet")
        expect(p, ext.id).not.toMatch(/как проверить, что оно работает|how to check it works/)
        expect(p, ext.id).not.toMatch(/[—–]/)
      }
    }
    const comments = registry.extensions.find((e) => e.id === "comments")!
    const ru = setupPrompt("ru", "claude", comments, "Alexandr_Palchikov")
    expect(ru).toContain("привязана ли к каналу группа обсуждений")
    expect(ru).toContain("Скажи прямо: это бета")
    expect(ru).toContain("когда команда SeoMeow включит расширение на своей стороне")
    expect(ru).toContain("код официального виджета Telegram")
    expect(ru).not.toContain("включить его пока нельзя")
    expect(ru).not.toMatch(/[—–]/)
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    // A planned extension without a doc (a community fork) falls back to the catalog page.
    const fork = { ...registry.extensions.find((e) => e.id === "audio2text")!, id: "community-audio2text" }
    expect(setupPrompt("ru", "claude", fork)).toContain("/#/ext/community-audio2text")
  })

  it("site-sync: the prompt gives the receiver and the open delivery service, asks for the page address and the domain check, starts with keep", () => {
    const siteSync = registry.extensions.find((e) => e.id === "site-sync")!
    for (const lang of LANGS) {
      const p = setupPrompt(lang, "claude", siteSync, "Alexandr_Palchikov")
      expect(p.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
      expect(p).toContain("list_posts")
      expect(p).toContain("get_post")
      expect(p).toContain("/api/v1/posts/{slug}")
      expect(p).toContain("keep")
      expect(p).toContain("/docs/extension-site-sync.html")
      expect(p).not.toMatch(/[—–]/)
    }
    expect(setupPrompt("ru", "claude", siteSync, "Alexandr_Palchikov")).toContain("TXT-запись в DNS или мета-тег")
    expect(setupPrompt("ru", "claude", siteSync, "Alexandr_Palchikov")).toContain("extensions/site-sync/receivers")
    expect(setupPrompt("ru", "claude", siteSync, "Alexandr_Palchikov")).not.toContain("включить его пока нельзя")
  })

  it("custom-domain: the prompt walks through the open service, says SeoMeow's edge is not on yet, no planned wording", () => {
    const customDomain = registry.extensions.find((e) => e.id === "custom-domain")!
    for (const lang of LANGS) {
      const p = setupPrompt(lang, "claude", customDomain, "Alexandr_Palchikov")
      expect(p.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
      expect(p).toContain("get_channel")
      expect(p).toContain("CNAME")
      expect(p).toContain("extensions/custom-domain")
      expect(p).toContain("npm run check")
      expect(p).toContain("edge_default_cert")
      expect(p).toContain("draft_extension_settings")
      expect(p).toContain("/docs/extension-custom-domain.html")
      expect(p).not.toMatch(/[\u2014\u2013]/)
    }
    const ru = setupPrompt("ru", "claude", customDomain, "Alexandr_Palchikov")
    expect(ru).toContain("Скажи прямо: это бета")
    expect(ru).not.toContain("включить его пока нельзя")
  })

  it("book: the prompt walks through the open service, sizes the archive by tags and says what is not there yet", () => {
    const book = registry.extensions.find((e) => e.id === "book")!
    for (const lang of LANGS) {
      const p = setupPrompt(lang, "claude", book, "Alexandr_Palchikov")
      expect(p.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
      expect(p).toContain("list_posts")
      expect(p).toContain("list_tags")
      expect(p).toContain("draft_extension_settings")
      expect(p).toContain("extensions/book")
      expect(p).toContain("npm run build -- --blog alexandr-palchikov.seomeow.com")
      expect(p).toContain("/docs/extension-book.html")
      expect(p).not.toMatch(/[\u2014\u2013]/)
    }
    const ru = setupPrompt("ru", "claude", book, "Alexandr_Palchikov")
    expect(ru).toContain("Скажи прямо: это бета")
    expect(ru).toContain("для чего книга")
    expect(ru).toContain("пересланные сервис пока не отличает")
    expect(ru).toContain("--confirm")
    expect(ru).not.toContain("включить его пока нельзя")
    expect(ru).not.toContain("сегодня собрать книгу нельзя")
  })

  it("book page: beta with honest steps to run the service, status with the live run; manifest says ads stay out and forwards are not marked yet", () => {
    const html = renderDetail(registry, "book", "ru")
    expect(html).toContain("Бета: открытый сервис собирает книгу")
    expect(html).toContain("cd extensions/book, npm run enable")
    expect(html).toContain("book.epub (проходит EPUBCheck)")
    expect(html).toContain("Чего пока нет")
    expect(html).toContain("122 поста, 9 глав, 38 картинок")
    expect(html).not.toContain("станут доступны")
    expect(html).not.toContain("включить его нельзя и книгу собрать нельзя")
    expect(html).not.toContain("вашем")
    const manifest = registry.extensions.find((e) => e.id === "book")!
    expect(manifest.status).toBe("beta")
    expect(manifest.description.ru).toContain("Бета: открытый сервис собирает книгу через публичный API")
    expect(manifest.description.ru).not.toContain("кода пока нет")
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    expect(manifest.scopes).toEqual(["posts:read", "channel:read"])
    expect(manifest.events ?? []).toEqual([])
    const props = (manifest.settings?.properties ?? {}) as Record<string, { default?: unknown; pattern?: string; minItems?: number; description?: string }>
    expect(props.formats?.default).toEqual(["pdf", "epub"])
    expect(props.formats?.minItems).toBe(1)
    expect(props.language?.pattern).toBe("^(source|[a-z]{2})$")
    expect(props.scope?.description).toContain("Пересланные из других каналов исключаются, когда у поста есть признак пересылки")
    expect(props.scope?.description).toContain("в открытом API его пока нет")
    expect(html).toContain("Пересланные из других каналов сервис пока не отличает")
    expect(JSON.stringify(manifest)).not.toMatch(/[\u2014\u2013]/)
  })

  it("avatar: the prompt walks through the open service and the MCP tools, says what goes to the model provider, and that it is beta", () => {
    const avatar = registry.extensions.find((e) => e.id === "avatar")!
    for (const lang of LANGS) {
      const p = setupPrompt(lang, "claude", avatar, "Alexandr_Palchikov")
      expect(p.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
      expect(p).toContain("extensions/avatar")
      expect(p).toContain("feat/phase-0")
      expect(p).toContain("https://alexandr-palchikov.seomeow.com")
      expect(p).toContain("avatar_find_posts")
      expect(p).toContain("SEOMEOW_MCP_AVATAR=1")
      expect(p).toContain("isAdvertising")
      expect(p).toContain("draft_extension_settings")
      expect(p).toContain("/docs/extension-avatar.html")
      expect(p).not.toMatch(/[—–]/)
    }
    const ru = setupPrompt("ru", "claude", avatar, "Alexandr_Palchikov")
    expect(ru).toContain("это бета")
    expect(ru).toContain("их тексты уходят этому провайдеру")
    expect(ru).toContain("Поиск по словам, не по смыслу")
    expect(ru).toContain("«Только владелец канала»")
    expect(ru).not.toContain("включить его пока нельзя")
  })

  it("avatar page: beta with honest run steps, what is not there yet and who owns it; manifest is beta with a history, posts by default, readers not built", () => {
    const html = renderDetail(registry, "avatar", "ru")
    expect(html).toContain("Бета: открытый сервис отвечает по постам канала")
    expect(html).toContain("npm run index -- --blog")
    expect(html).toContain("npm run report -- --views telegram")
    expect(html).toContain("http://127.0.0.1:8790")
    expect(html).toContain("если ни один пост не подходит, сервис так и скажет")
    expect(html).toContain("Чего пока нет")
    expect(html).toContain("ревью и слияние PR #1 - команда")
    expect(html).toContain("Цена не решена")
    expect(html).toContain("beta. Работает: сервис extensions/avatar")
    expect(html).toContain("data-changelog-jump")
    // Nothing that works is still promised as "soon"; nothing unbacked is promised.
    expect(html).not.toContain("Пока расширение не вышло")
    expect(html).not.toContain("станут доступны")
    expect(html).not.toContain("На них не обучаются сторонние модели")
    expect(html).not.toContain("вашем")
    const manifest = registry.extensions.find((e) => e.id === "avatar")!
    expect(manifest.status).toBe("beta")
    expect(manifest.version).toBe("0.1.1")
    expect(manifest.changelog?.[0]?.by).toEqual(["AleksandrPalchikov"])
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    expect(manifest.description.ru).toContain("Бета: открытый сервис")
    expect(manifest.description.ru).toContain("Кнопки в кабинете SeoMeow нет")
    expect(manifest.description.ru).not.toContain("кода пока нет")
    expect(manifest.scopes).toEqual(["posts:read", "channel:read", "stats:read"])
    expect(manifest.events ?? []).toEqual([])
    const props = (manifest.settings?.properties ?? {}) as Record<string, { default?: unknown; minItems?: number; description?: string; oneOf?: { const: string; description?: string }[]; items?: { oneOf?: { const: string; description?: string }[] } }>
    expect(props.visibility?.default).toBe("private")
    expect(props.visibility?.oneOf?.find((o) => o.const === "public_on_blog")?.description).toContain("Не собрано")
    expect(props.visibility?.oneOf?.find((o) => o.const === "public_on_blog")?.description).toContain("только как ассистент")
    expect(props.sources?.default).toEqual(["posts"])
    expect(props.sources?.minItems).toBe(1)
    expect(props.sources?.items?.oneOf?.find((o) => o.const === "comments")?.description).toContain("После выхода расширения comments и решения команды о персональных данных комментаторов")
    expect(props.analysis_reports?.default).toEqual(["themes", "tone", "evolution", "resonance", "ideas"])
    expect(props.persona_strictness?.oneOf?.find((o) => o.const === "close_to_author")?.description).toContain("Только для владельца канала")
    expect(JSON.stringify(manifest)).not.toMatch(/[—–]/)
    // The picture shows what the service does (an answer with its source posts) and stays inside its 270px frame.
    const svg = readFileSync(join(import.meta.dirname, "..", "assets", "media", "avatar.svg"), "utf8")
    expect(svg).toContain(">Источники<")
    expect(svg).toContain('<rect x="30" y="22" width="290" height="228"')
  })

  it("audio2text: the prompt walks through the open service, the engine choice and says the blog has no block yet", () => {
    const ext = registry.extensions.find((e) => e.id === "audio2text")!
    for (const lang of LANGS) {
      const p = setupPrompt(lang, "claude", ext, "Alexandr_Palchikov")
      expect(p.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
      expect(p).toContain("extensions/audio2text")
      expect(p).toContain("npm run demo")
      expect(p).toContain("npm run enable -- --blog")
      expect(p).not.toContain("npm run transcribe -- --blog")
      expect(p).toContain("SEOMEOW_AUDIO2TEXT_PROVIDER=openai")
      expect(p).toContain("SEOMEOW_AUDIO2TEXT_WHISPER_MODEL")
      expect(p).toContain("--confirm")
      expect(p).toContain("list_posts")
      expect(p).toContain("draft_extension_settings")
      expect(p).toContain("/docs/extension-audio2text.html")
      expect(p).not.toMatch(/[\u2014\u2013]/)
    }
    const ru = setupPrompt("ru", "claude", ext, "Alexandr_Palchikov")
    expect(ru).toContain("Скажи прямо: это бета")
    expect(ru).toContain("в самом блоге блока под постом пока нет")
    expect(ru).toContain("меньше 150 букв и цифр")
    expect(ru).not.toContain("включить его пока нельзя")
  })

  it("audio2text page: beta with honest steps (demo, engine, own blog, no block on the blog yet); manifest beta 0.1.1 with safe defaults", () => {
    const html = renderDetail(registry, "audio2text", "ru")
    expect(html).toContain("Бета: открытый сервис расшифровывает голосовые, кружки и видео канала")
    expect(html).toContain("npm run demo")
    expect(html).toContain("SEOMEOW_AUDIO2TEXT_WHISPER_MODEL")
    // 0.1.1: --blog once on enable; hide and disable need no --blog; a paid remote engine only explicitly.
    expect(html).toContain("npm run enable -- --blog &lt;канал&gt; (блог запоминается")
    expect(html).not.toContain("npm run transcribe -- --blog")
    expect(html).toContain("npm run cli -- hide &lt;slug&gt;")
    expect(html).toContain("SEOMEOW_AUDIO2TEXT_PROVIDER=openai")
    expect(html).toContain("Под постом в самом блоге блока пока нет")
    expect(html).toContain("задачи V1-V4")
    expect(html).toContain("beta. Работает: сервис extensions/audio2text")
    expect(html).toContain("ImageResource")
    expect(html).toContain("-l auto")
    expect(html).toContain("«Thank you.»")
    // No "coming soon" wording for what works.
    for (const gone of ["Скоро: в разработке", "кода пока нет", "Пока расширение не вышло", "станут доступны", "Движок и провайдер не выбраны"]) expect(html, gone).not.toContain(gone)
    expect(html).not.toContain("вашем")
    const manifest = registry.extensions.find((e) => e.id === "audio2text")!
    expect(manifest.status).toBe("beta")
    expect(manifest.version).toBe("0.1.1")
    expect(manifest.changelog?.[0]?.by).toEqual(["AleksandrPalchikov"])
    expect(manifest.description.ru).toContain("Бета: открытый сервис")
    expect(manifest.description.ru).toContain("В самом блоге блока пока нет")
    expect(manifest.description.ru).toContain("Цена не решена")
    expect(manifest.description.ru).not.toContain("кода пока нет")
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    expect(manifest.scopes).toEqual(["posts:read"])
    expect(manifest.events ?? []).toEqual([])
    expect(manifest.pricing).toBeUndefined()
    const props = (manifest.settings?.properties ?? {}) as Record<string, { default?: unknown; minItems?: number; minimum?: number; maximum?: number; description?: string; items?: { oneOf?: { const: string; description?: string }[] } }>
    expect(props.media_kinds?.default).toEqual(["voice", "video_note"])
    expect(props.media_kinds?.minItems).toBe(1)
    expect(props.media_kinds?.description).toContain("голосовое или кружок без текста сегодня не становится постом")
    expect(props.media_kinds?.items?.oneOf?.find((o) => o.const === "video")?.description).toContain("youtube-transcript")
    expect(props.max_duration_minutes?.default).toBe(10)
    expect(props.max_duration_minutes?.maximum).toBe(60)
    expect(props.display?.default).toBe("collapsed")
    expect(props.transcribe_archive?.default).toBe(false)
    expect(props.transcribe_archive?.description).toContain("только после подтверждения")
    expect(props.transcribe_archive?.description).toContain("--confirm")
    expect(JSON.stringify(manifest)).not.toMatch(/[\u2014\u2013]/)
    // The picture shows the block the service writes (a transcript under the post, no player) and stays inside its 270px frame.
    const svg = readFileSync(join(import.meta.dirname, "..", "assets", "media", "audio2text.svg"), "utf8")
    expect(svg).toContain(">Расшифровка голосового · 3:23<")
    expect(svg).toContain(">Сделана автоматически, возможны ошибки<")
    expect(svg).toContain('<rect x="40" y="22" width="400" height="228"')
    expect(svg).not.toContain("Текст из аудио")
  })

  it("translate: the prompt walks through the open service, says demo without a key, the archive after a confirmation, no /en/ on the blog yet", () => {
    const translate = registry.extensions.find((e) => e.id === "translate")!
    for (const lang of LANGS) {
      const p = setupPrompt(lang, "claude", translate, "Alexandr_Palchikov")
      expect(p.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
      expect(p).toContain("list_posts")
      expect(p).toContain("draft_extension_settings")
      expect(p).toContain("/docs/extension-translate.html")
      expect(p).toContain("extensions/translate")
      expect(p).toContain("npm run estimate -- --blog alexandr-palchikov.seomeow.com")
      expect(p).toContain("sync --confirm")
      expect(p).not.toMatch(/[\u2014\u2013]/)
    }
    const ru = setupPrompt("ru", "claude", translate, "Alexandr_Palchikov")
    expect(ru).toContain("Без ключа модели перевод демонстрационный")
    expect(ru).toContain("адресов /en/ и hreflang пока нет")
    expect(ru).toContain("что не переводить")
    expect(ru).not.toContain("включить его пока нельзя")
  })

  it("translate page: beta with honest steps (the open service, demo without a key, the blog's /en/ after the team); manifest without webhooks, with source_language, archive off by default", () => {
    const html = renderDetail(registry, "translate", "ru")
    expect(html).toContain("Бета: открытый сервис переводит посты и собирает страницы с hreflang")
    expect(html).toContain("cd extensions/translate, npm run enable")
    expect(html).toContain("у страниц стоит noindex")
    expect(html).toContain("это следующий шаг")
    expect(html).toContain("Gemma 3 12B")
    expect(html).toContain("Язык канала")
    expect(html).not.toContain("вашем")
    expect(html).not.toContain("Скоро: в разработке")
    expect(html).not.toContain("станут доступны")
    const manifest = registry.extensions.find((e) => e.id === "translate")!
    expect(manifest.status).toBe("beta")
    expect(manifest.pricing).toBe("paid")
    expect(manifest.description.ru).toContain("Бета: открытый сервис переводит посты")
    expect(manifest.description.ru).toContain("Цена не решена")
    expect(manifest.description.ru).not.toContain("кода пока нет")
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    expect(manifest.scopes).toEqual(["posts:read", "channel:read"])
    expect(manifest.events ?? []).toEqual([])
    const props = (manifest.settings?.properties ?? {}) as Record<string, { default?: unknown; pattern?: string; items?: { enum?: string[] } }>
    expect(props.translate_history?.default).toBe(false)
    expect(props.source_language?.default).toBe("auto")
    expect(props.source_language?.pattern).toBe("^(auto|[a-z]{2})$")
    expect(props.languages?.items?.enum).toContain("ru")
    expect(JSON.stringify(manifest)).not.toMatch(/[\u2014\u2013]/)
    expect(renderDetail(registry, "translate", "en")).toContain("Beta: an open service translates posts")
  })

  it("custom-domain page: beta with honest steps (the open service, own edge today, SeoMeow's edge after the team), a domain setting", () => {
    const html = renderDetail(registry, "custom-domain", "ru")
    expect(html).toContain("Бета: проверка домена и конфигурация края работают")
    expect(html).toContain("cd extensions/custom-domain, npm run enable")
    expect(html).toContain("npm run edge -- caddy")
    expect(html).toContain("edge_default_cert")
    expect(html).not.toContain("Скоро: в разработке")
    expect(html).not.toContain("станут доступны")
    expect(html).not.toContain("вашем")
    const manifest = registry.extensions.find((e) => e.id === "custom-domain")!
    expect(manifest.status).toBe("beta")
    expect(manifest.description.ru).toContain("На краю сети SeoMeow пока не включено")
    expect(manifest.description.ru).not.toContain("кода пока нет")
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    const props = (manifest.settings?.properties ?? {}) as Record<string, { format?: string }>
    expect(props.domain?.format).toBe("hostname")
    expect(manifest.settings?.required).toEqual(["domain"])
    expect(JSON.stringify(manifest)).not.toMatch(/[\u2014\u2013]/)
    expect(renderDetail(registry, "custom-domain", "en")).toContain("Beta: the domain check and the edge config work")
  })

  it("site-sync page: beta, real steps (receiver, delivery service, domain check, the team's switch), honest status, keep by default", () => {
    const html = renderDetail(registry, "site-sync", "ru")
    expect(html).toContain("Бета: сервис доставки и приёмники для сайта работают")
    for (const step of ["extensions/site-sync/receivers", "/wp-json/seomeow/v1/webhook", "npm run cli -- secret --show", "npm run watch", "verify token", "переключателя пока нет"]) expect(html, step).toContain(step)
    expect(html).toContain("все четыре проверены вживую: Next.js 15 после next build, Express 5, WordPress 6 в Docker")
    expect(html).toContain("блог не ставит canonical и 301 на сайт владельца")
    // Nothing that is not there: no "coming soon" for what works, no "no code".
    expect(html).not.toContain("Скоро: в разработке, кода пока нет")
    expect(html).not.toContain("кода расширения нет")
    expect(html).not.toContain("вашем сайте")
    const manifest = registry.extensions.find((e) => e.id === "site-sync")!
    expect(manifest.status).toBe("beta")
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    expect(manifest.description.ru).toContain("блог их пока не применяет")
    expect(manifest.description.ru).not.toContain("Tilda")
    expect(manifest.description.ru).not.toMatch(/\b(ты|вы|твой|ваш|твоём|вашем)\b/i)
    const props = (manifest.settings?.properties ?? {}) as Record<string, { default?: unknown; description?: string; oneOf?: { const: string; description?: string }[] }>
    expect(props.seomeow_indexing?.default).toBe("keep")
    expect(props.webhook_url).toBeDefined()
    const redirect = props.seomeow_indexing?.oneOf?.find((o) => o.const === "redirect_to_site")
    expect(redirect?.description).not.toContain("IndexNow пингует домен владельца")
    expect(JSON.stringify(manifest)).not.toMatch(/[—–]/)
    expect(renderDetail(registry, "site-sync", "en")).toContain("Beta: the delivery service and the site receivers work")
  })

  it("comments page: beta, real steps (group, widget code, open service, the blog after the team), status and privacy in the developer block", () => {
    const html = renderDetail(registry, "comments", "ru")
    expect(html).toContain("Бета: виджет обсуждения и сервис comments работают")
    expect(html).toContain("Привяжи к каналу группу обсуждений")
    expect(html).toContain("data-telegram-discussion=&quot;&lt;канал&gt;/&lt;номер поста&gt;&quot;")
    expect(html).toContain("extensions/comments")
    expect(html).toContain("когда команда SeoMeow включит расширение на своей стороне")
    expect(html).toContain("SEOMEOW_EXTENSIONS_AVAILABLE")
    expect(html).toContain("Comment внутри BlogPosting")
    // Nothing that is not there: no crawler reading replies today, no "coming soon" for what works.
    expect(html).not.toContain("их читает краулер SeoMeow")
    expect(html).not.toContain("Скоро: в разработке, кода пока нет")
    const manifest = registry.extensions.find((e) => e.id === "comments")!
    expect(manifest.status).toBe("beta")
    expect(manifest.contributors).toEqual(["AleksandrPalchikov"])
    expect(Object.keys(manifest.settings?.properties ?? {})).not.toContain("enabled")
    expect(manifest.description.ru).not.toContain("DiscussionForumPosting")
    expect(manifest.description.ru).not.toMatch(/\b(ты|вы|твой|ваш)\b/i)
    expect(renderDetail(registry, "comments", "en")).toContain("Beta: the discussion widget and the comments service work")
  })

  it("embed: the prompt sets the number of posts and the theme and walks through the site builder", () => {
    const embed = registry.extensions.find((e) => e.id === "embed")!
    const ru = setupPrompt("ru", "claude", embed, "alpha.seomeow.com")
    expect(ru).toContain("сколько постов показывать (1-20), какую тему")
    expect(ru).toContain('embed_snippet (channel "alpha.seomeow.com", limit, theme)')
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("Tilda - блок T123 «HTML-код»")
    expect(ru).toContain("WordPress - блок «Произвольный HTML»")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", embed)
    expect(en).toContain("embed_snippet (channel, limit, theme)")
    expect(en).toContain("Custom HTML")
    const modal = renderSetupModalBody(registry, "ru", { tool: "claude", extId: "embed", channel: "" })
    expect(modal).toContain("Черновик настроек")
    expect(modal).toContain("&quot;limit&quot;: 5")
    expect(modal).toContain("&quot;theme&quot;: &quot;auto&quot;")
  })

  it("rss: the prompt sets the number of posts and full text, gives the feed address and where to paste it", () => {
    const rss = registry.extensions.find((e) => e.id === "rss")!
    const ru = setupPrompt("ru", "claude", rss, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain("get_extension_setup (id \"rss\", channel \"alpha.seomeow.com\")")
    expect(ru).toContain("сколько последних постов держать в ленте (1-50)")
    expect(ru).toContain("и проверить настройки через draft_extension_settings")
    expect(ru).toContain("- Сколько последних постов в ленте: число от 1 до 50 (по умолчанию: 20)")
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("Дай адрес ленты: https://alpha.seomeow.com/rss.")
    expect(ru).toContain("Feedly")
    expect(ru).toContain("Telegram-бот для RSS")
    expect(ru).not.toMatch(/Дзен|[—–]/)
    const en = setupPrompt("en", "cursor", rss)
    expect(en).toContain("https://<channel>.seomeow.com/rss")
    const modal = renderSetupModalBody(registry, "ru", { tool: "claude", extId: "rss", channel: "" })
    expect(modal).toContain("Черновик настроек")
    expect(modal).toContain("&quot;limit&quot;: 20")
    expect(modal).toContain("&quot;full_content&quot;: true")
  })

  it("indexnow: the prompt says it is on by default, where to turn it off and what that means", () => {
    const indexnow = registry.extensions.find((e) => e.id === "indexnow")!
    const ru = setupPrompt("ru", "claude", indexnow, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain('get_extension_setup (id "indexnow", channel "alpha.seomeow.com")')
    expect(ru).toContain("включено по умолчанию и настроек у него нет")
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    // Beta: the chat must not tell the author the switch works today.
    expect(ru).toContain("это бета, выключение заработает после запуска расширений в кабинете, а пока IndexNow работает для всех блогов")
    expect(ru).not.toMatch(/выключить «IndexNow» и как включить обратно/)
    expect(ru).toContain("задним числом ничего не отправляется")
    expect(ru).toContain("https://alpha.seomeow.com/sitemap.xml")
    expect(ru).not.toContain("draft_extension_settings")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", indexnow)
    expect(en).toContain("https://<channel>.seomeow.com/sitemap.xml")
    expect(en).toContain("#/ext/indexnow")
    expect(en).toContain("it is beta, turning it off starts working once extensions launch")
  })

  it("youtube-transcript: the prompt checks a post with get_post, says beta and that off hides, not deletes", () => {
    const yt = registry.extensions.find((e) => e.id === "youtube-transcript")!
    const ru = setupPrompt("ru", "claude", yt, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain('get_extension_setup (id "youtube-transcript", channel "alpha.seomeow.com")')
    expect(ru).toContain("включено по умолчанию и настроек у него нет")
    expect(ru).toContain("list_posts, затем get_post")
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("это бета, выключение заработает после запуска расширений в кабинете")
    expect(ru).toContain("готовые скрываются из блога, но не удаляются и возвращаются при включении")
    expect(ru).not.toContain("draft_extension_settings")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", yt)
    expect(en).toContain("#/ext/youtube-transcript")
    expect(en).toContain("hidden from the blog but not deleted")
  })

  it("ai-alt: the prompt checks the latest posts with get_post, says the pause, beta and that off hides, not deletes", () => {
    const alt = registry.extensions.find((e) => e.id === "ai-alt")!
    const ru = setupPrompt("ru", "claude", alt, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain('get_extension_setup (id "ai-alt", channel "alpha.seomeow.com")')
    expect(ru).toContain("включено по умолчанию и настроек у него нет")
    expect(ru).toContain("создание новых описаний сейчас на паузе")
    expect(ru).toContain("list_posts, затем get_post у каждого")
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("это бета, выключение заработает после запуска расширений в кабинете")
    expect(ru).toContain("описания скрываются из блога, но не удаляются и возвращаются при включении")
    expect(ru).not.toContain("draft_extension_settings")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", alt)
    expect(en).toContain("#/ext/ai-alt")
    expect(en).toContain("making new descriptions is paused")
    expect(en).toContain("hidden from the blog but not deleted")
  })

  it("ai-alt doc: honest about the paused task, the switch, the fallback alt and the tests", () => {
    const doc = readFileSync(resolve(dirname(INDEX_FILE), "..", "docs", "extensions", "ai-alt.md"), "utf8")
    expect(doc).toContain("Статус: beta")
    expect(doc).toContain("задача **не запускается**")
    expect(doc).toContain("81ca8ce")
    expect(doc).toContain("«Фотография поста»")
    expect(doc).toContain('"alt": null')
    expect(doc).toContain("indexnow,youtube-transcript,ai-alt")
    expect(doc).toContain("ImageAltSwitch")
    expect(doc).toContain("create-seomeow-extension my-ai-alt --from ai-alt")
    expect(doc).not.toMatch(/ИИ сам напишет|гарантир/)
    // The task as it is after backend master #43: claims, off channels left out of the claim, no streamed chunks
    expect(doc).toContain("ai_job_claims")
    expect(doc).toContain("ExtensionService.channelsOff")
    expect(doc).not.toContain("кусками по 1000")
  })

  it("insights: the prompt asks the frequency, checks it with draft_extension_settings, names the card date, /digest off and that off deletes nothing", () => {
    const ins = registry.extensions.find((e) => e.id === "insights")!
    const ru = setupPrompt("ru", "claude", ins, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain('get_extension_setup (id "insights", channel "alpha.seomeow.com")')
    expect(ru).toContain("включено по умолчанию и отчёт приходит раз в два месяца")
    expect(ru).toContain("раз в два месяца, раз в месяц или не присылать")
    expect(ru).toContain("draft_extension_settings")
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("дата следующего отчёта")
    expect(ru).toContain("/digest off и /digest on")
    expect(ru).toContain("выключение ничего не удаляет")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", ins)
    expect(en).toContain("#/ext/insights")
    expect(en).toContain("the bot command wins over the dashboard")
  })

  it("insights doc: honest beta, the schedule pinned to the same values as the bot and the cabinet, the sync rules", () => {
    const doc = readFileSync(resolve(dirname(INDEX_FILE), "..", "docs", "extensions", "insights.md"), "utf8")
    expect(doc).toContain("Статус: beta")
    expect(doc).toContain("ни одному автору отчёт ещё не отправлялся")
    expect(doc).toContain("FNV-1a")
    expect(doc).toContain("2026-12-27T09:00")
    expect(doc).toContain("indexnow,youtube-transcript,ai-alt,insights")
    expect(doc).toContain("?steps=0")
    expect(doc).toContain("`/digest off` в боте")
    expect(doc).toContain("create-seomeow-extension my-insights --from insights")
    expect(doc).not.toMatch(/гарантир|в топ/)
  })

  it("max-export: the prompt explains the one-time transfer, the card and the 'скоро' button, the MAX admin step and that off deletes nothing", () => {
    const max = registry.extensions.find((e) => e.id === "max-export")!
    const ru = setupPrompt("ru", "claude", max, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain('get_extension_setup (id "max-export", channel "alpha.seomeow.com")')
    expect(ru).toContain("это разовый перенос: новые посты в MAX сами не попадут")
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("«Открыть бота в MAX»")
    expect(ru).toContain("пока кнопка неактивна с пометкой «скоро»")
    expect(ru).toContain("добавить бота администратором")
    expect(ru).toContain("выключение ничего не удаляет")
    expect(ru).toContain("никому не пишешь")
    expect(ru).not.toContain("draft_extension_settings")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", max)
    expect(en).toContain("#/ext/max-export")
    expect(en).toContain("a transfer already running finishes")
  })

  it("max-export doc: honest beta, the payload format with the vector shared by backend and bot, the decision table, the fix, live cross-posting as a separate extension", () => {
    const doc = readFileSync(resolve(dirname(INDEX_FILE), "..", "docs", "extensions", "max-export.md"), "utf8")
    expect(doc).toContain("Статус: beta")
    expect(doc).toContain("ни одного переноса через кабинет не было")
    expect(doc).toContain("AWlVuQBzZW9tZW93X3Rlc3Tz1nOgE--h1XOsTHk")
    expect(doc).toContain("GET /api/v1/admin/extensions/max-export/start-link")
    expect(doc).toContain("require_owner_link")
    expect(doc).toContain("Этот канал не ваш")
    expect(doc).toContain("`max-crosspost`")
    expect(doc).toContain("create-seomeow-extension my-max-export --from max-export")
    expect(doc).not.toMatch(/гарантир|в топ/)
  })

  it("is-ai-ready: the prompt names the card and its button, the audit link with the blog until then, no ranking promise, off only removes the button", () => {
    const ext = registry.extensions.find((e) => e.id === "is-ai-ready")!
    const ru = setupPrompt("ru", "claude", ext, "alpha.seomeow.com")
    expect(ru.split("\n").length).toBeLessThanOrEqual(SETUP_PROMPT_MAX_LINES)
    expect(ru).toContain('get_extension_setup (id "is-ai-ready", channel "alpha.seomeow.com")')
    expect(ru).toContain("https://alpha.seomeow.com/dashboard/extensions")
    expect(ru).toContain("«Проверить блог»")
    expect(ru).toContain("открой https://seomeow.com/is-ai-ready и введи адрес https://alpha.seomeow.com")
    expect(ru).toContain("что SeoMeow уже делает сам (robots.txt, sitemap, llms.txt)")
    expect(ru).toContain("Не обещай место в поиске или в ответах ИИ")
    expect(ru).toContain("Фразы про выдачу на странице проверки - реклама GolOps, а не результат проверки")
    expect(ru).toContain("выключение убирает только кнопку из кабинета")
    expect(ru).toContain("не запускаешь проверку за меня")
    expect(ru).not.toContain("draft_extension_settings")
    expect(ru).not.toMatch(/[—–]/)
    const en = setupPrompt("en", "cursor", ext)
    expect(en).toContain("#/ext/is-ai-ready")
    expect(en).toContain("https://<channel>.seomeow.com")
    expect(en).toContain("Promise no position in search")
  })

  it("is-ai-ready doc: honest beta with the live run, the prefill flag, no spend by link, the limits, the code map", () => {
    const doc = readFileSync(resolve(dirname(INDEX_FILE), "..", "docs", "extensions", "is-ai-ready.md"), "utf8")
    expect(doc).toContain("Статус: beta")
    expect(doc).toContain("оценку 99 из 100")
    expect(doc).toContain("AI_READY_URL_PREFILL")
    // Browser checks are said with what was mocked (login, backend) and what was not done.
    expect(doc).toContain("backend и вход Keycloak подменены моком")
    expect(doc).toContain("Сквозной прогон «кабинет -> проверка» сделан тоже локально")
    expect(doc).toContain("«Анализировать» не нажимали")
    expect(doc).toContain("Ссылка не тратит деньги")
    expect(doc).toContain("общий потолок 25 в час и 100 в сутки")
    expect(doc).toContain("utils/urlPrefill.ts")
    expect(doc).toContain("tests/isAiReadyExtension.test.ts")
    expect(doc).toContain("create-seomeow-extension my-is-ai-ready --from is-ai-ready")
    // Brand: the page is GolOps-branded for now, said as an open question, not as a SeoMeow app.
    expect(doc).toContain("страница пока в оформлении GolOps")
    expect(doc).toContain("решение команды не принято")
    expect(doc).not.toMatch(/приложени[а-я]* SeoMeow|инструмент[а-я]* SeoMeow/)
    // Data: the third parties, with the code that sends the address.
    expect(doc).toContain("Google Analytics 4 и Яндекс Метрика")
    expect(doc).toContain("trackAnalysisSubmit")
    expect(doc).toContain("Firecrawl (скачивает страницу), модели через Baseten")
    // The limit key is the edge node, said plainly.
    expect(doc).toContain("ключ общий для всех, кто пришёл через один узел")
    // Contributor task 3 points at the code that copies the description.
    expect(doc).toContain("Описание копируется в `scaffoldExtension`")
    expect(doc).not.toMatch(/гарантир|в топ(?!»)/)
  })

  it("the modal shows what the chat will answer and the settings draft (or the steps)", () => {
    const translate = renderSetupModalBody(registry, "ru", { tool: "claude", extId: "translate", channel: "" })
    expect(translate).toContain("Подключить «Перевод блога на другие языки» через ИИ-чат")
    expect(translate).not.toContain("chat-demo")
    expect(translate).not.toContain('class="terminal"')
    expect(translate).toContain("Черновик настроек")
    const sitemap = renderSetupModalBody(registry, "en", { tool: "codex", extId: "sitemap", channel: "" })
    expect(sitemap).toContain("codex mcp add seomeow")
    expect(sitemap).toContain("Steps the chat explains")
  })
})

describe("feedback form (P0.3)", () => {
  it("validates like the backend and builds the request body", () => {
    const base = { type: "idea" as const, text: "Очень нужна выгрузка в CSV", telegram: "alex_p1", contact_ok: true, page_url: "https://x/#/ext/rss", website: "" }
    expect(validateFeedback(base)).toEqual({})
    expect(validateFeedback({ ...base, text: "коротко" })).toEqual({ text: "feedbackTextShort" })
    expect(validateFeedback({ ...base, text: "x".repeat(2001) })).toEqual({ text: "feedbackTextLong" })
    expect(validateFeedback({ ...base, telegram: "@abc" })).toEqual({ telegram: "feedbackTelegramInvalid" })
    expect(validateFeedback({ ...base, telegram: "@a-b-c-d-e" })).toEqual({ telegram: "feedbackTelegramInvalid" })
    const req = feedbackRequest("https://api.example.com/", "rss", base)
    expect(req.url).toBe("https://api.example.com/api/v1/extensions/rss/feedback")
    expect(JSON.parse(req.body)).toEqual({ ...base, telegram: "@alex_p1" })
  })

  describe("in a DOM", () => {
    beforeAll(() => {
      ;(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__ = true
    })
    afterEach(() => {
      location.hash = ""
    })

    async function page(fetchImpl: typeof fetch | undefined, base: string | null) {
      const { mount } = await import("../src/app.js")
      document.body.innerHTML = `<main id="app"></main><dialog id="dev-modal"><div data-dev-modal-body></div></dialog>`
      const root = document.getElementById("app")!
      const app = mount(root, registry, "ru", {}, { feedbackBase: base, fetch: fetchImpl })
      location.hash = "#/ext/rss"
      app.render()
      const form = root.querySelector<HTMLFormElement>("[data-feedback-form]")!
      const fill = (text: string, telegram: string) => {
        form.querySelector<HTMLTextAreaElement>("textarea[name=text]")!.value = text
        form.querySelector<HTMLInputElement>("input[name=telegram]")!.value = telegram
        form.dispatchEvent(new Event("submit", { cancelable: true }))
      }
      const status = () => form.querySelector("[data-fb-status]")!
      return { app, root, form, fill, status }
    }

    it("shows field errors without sending, then success after a 202", async () => {
      const fetchMock = vi.fn(async () => new Response('{"status":"accepted"}', { status: 202 }))
      const { form, fill, status } = await page(fetchMock as unknown as typeof fetch, "https://api.example.com")
      fill("коротко", "x")
      expect(fetchMock).not.toHaveBeenCalled()
      expect(form.querySelector('[data-fb-error="text"]')!.textContent).toContain("хотя бы 10")
      expect(form.querySelector("textarea")!.getAttribute("aria-invalid")).toBe("true")
      fill("Хочу экспорт RSS в Дзен, очень нужно", "@alex_p1")
      await vi.waitFor(() => expect(status().textContent).toContain("Спасибо"))
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe("https://api.example.com/api/v1/extensions/rss/feedback")
      expect(JSON.parse(String(init.body))).toMatchObject({ type: "idea", telegram: "@alex_p1", contact_ok: true, website: "" })
      expect(init.credentials).toBe("omit")
    })

    it("explains rate limits and network errors, and keeps the text when sending is not configured", async () => {
      const limited = await page((async () => new Response("{}", { status: 429 })) as unknown as typeof fetch, "https://api.example.com")
      limited.fill("Хочу экспорт RSS в Дзен, очень нужно", "alex_p1")
      await vi.waitFor(() => expect(limited.status().textContent).toContain("Слишком много"))
      expect(limited.status().getAttribute("role")).toBe("alert")

      const offline = await page((async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch, "https://api.example.com")
      offline.fill("Хочу экспорт RSS в Дзен, очень нужно", "alex_p1")
      await vi.waitFor(() => expect(offline.status().textContent).toContain("Не получилось"))

      const none = await page(undefined, null)
      none.fill("Хочу экспорт RSS в Дзен, очень нужно", "alex_p1")
      expect(none.status().textContent).toContain("откроется после запуска")
      expect(none.form.querySelector("textarea")!.value).toContain("Дзен")
    })

    it("#/ext/<id>?open=setup opens the AI-chat modal; closing it drops ?open from the address", async () => {
      const { app } = await page(undefined, null)
      const dialog = document.getElementById("dev-modal") as HTMLDialogElement
      location.hash = "#/ext/translate?open=setup"
      app.render()
      expect(dialog.hasAttribute("open")).toBe(true)
      expect(dialog.querySelector("[data-dev-prompt]")!.textContent).toContain("/#/ext/translate")
      ;(dialog.querySelector('[data-setup-tool="cursor"]') as HTMLButtonElement).click()
      expect(dialog.querySelector("[data-dev-prompt]")!.textContent).toContain(".cursor/mcp.json")
      const channel = dialog.querySelector<HTMLInputElement>("[data-setup-channel]")!
      channel.value = "durov"
      channel.dispatchEvent(new Event("input", { bubbles: true }))
      expect(dialog.querySelector("[data-dev-prompt]")!.textContent).toContain("https://durov.seomeow.com/dashboard/extensions")
      dialog.close()
      expect(location.hash).toBe("#/ext/translate")

      location.hash = "#/ext/rss?open=customize"
      app.render()
      expect(dialog.querySelector("[data-dev-prompt]")!.textContent).toContain("--from rss")
    })
  })
})

describe("\"See an example\" on the extension page", () => {
  const base = registry.extensions.find((e) => e.id === "rss")!
  const ex = (n: number): ExtensionManifest["examples"] =>
    Array.from({ length: n }, (_, i) => ({ title: { ru: `Кейс ${i + 1}`, en: `Case ${i + 1}` }, url: i === 0 ? "https://blog.seomeow.com/rss.xml" : `demo/rss/${i}/`, note: { ru: `Заметка ${i + 1}`, en: `Note ${i + 1}` } }))

  it("no examples: no button", () => {
    const { examples: _, ...none } = base
    expect(examplesButton(none, "ru")).toBe("")
    expect(renderDetail({ ...registry, extensions: [none] }, "rss", "ru")).not.toContain("btn-example")
  })

  it("one example: a secondary link to it, in a new tab, left of the main button", () => {
    for (const lang of LANGS) {
      const html = examplesButton({ ...base, examples: ex(1) }, lang)
      expect(html).toContain('href="https://blog.seomeow.com/rss.xml"')
      expect(html).toContain('target="_blank" rel="noopener"')
      expect(html).toContain(lang === "ru" ? "Посмотреть пример" : "See an example")
      expect(html).not.toContain("btn-go")
      expect(html).not.toContain("<details")
    }
    const page = renderDetail({ ...registry, extensions: [{ ...base, examples: ex(1) }] }, "rss", "ru")
    expect(page.indexOf("btn-example")).toBeGreaterThan(-1)
    expect(page.indexOf("btn-example")).toBeLessThan(page.indexOf("data-connect-jump"))
  })

  it("several examples: a menu of cases with titles and notes; demo paths stay relative to the site", () => {
    const html = examplesButton({ ...base, examples: ex(3) }, "en")
    expect(html).toContain("<details class=\"examples\" data-examples>")
    expect(html.match(/class="examples-item"/g)).toHaveLength(3)
    expect(html).toContain("Case 2")
    expect(html).toContain("Note 3")
    expect(html).toMatch(/href="(?:dist\/)?demo\/rss\/1\/"/)
    expect(html.match(/target="_blank"/g)).toHaveLength(3)
  })

  it("an address that slipped past the schema is dropped, not linked", () => {
    expect(examplesButton({ ...base, examples: [{ title: { ru: "x", en: "x" }, url: "javascript:alert(1)" }] }, "ru")).toBe("")
    expect(examplesButton({ ...base, examples: [{ title: { ru: "x", en: "x" }, url: "demo/../x" }] }, "ru")).toBe("")
  })

  it("the catalog card has no example button", () => {
    const jobs = registry.extensions.find((e) => e.id === "jobs")!
    expect(renderCard(jobs, "ru")).not.toContain("btn-example")
  })
})

describe("catalog home: one card per extension, live first, then by rank", () => {
  const ids = (html: string) => {
    document.body.innerHTML = html
    return [...document.querySelectorAll<HTMLElement>("[data-ext-id]")].map((el) => el.dataset.extId!)
  }
  const LIVE = ["sitemap", "indexnow", "llms-txt", "youtube-transcript", "ads-erid"]
  const MORE = ["jobs", "crosspost", "translate", "comments", "embed", "site-sync", "custom-domain", "book", "avatar", "audio2text", "rss", "ai-alt", "insights", "is-ai-ready", "max-export"]

  it("every id exactly once in the home DOM, in both languages; no featured or recent shelves", () => {
    for (const lang of LANGS) {
      const list = ids(renderHome(registry, lang, EMPTY_FILTERS))
      expect(list.length, lang).toBe(registry.count)
      expect(new Set(list).size, lang).toBe(registry.count)
      expect(document.querySelectorAll("[data-shelf]").length).toBe(2)
    }
    expect(renderHome(registry, "ru", EMPTY_FILTERS)).not.toMatch(/Избранное|Недавно добавлены/)
  })

  it("the default order: the live shelf, then the rest by manifest rank", () => {
    expect(ids(renderResults(registry, "ru", EMPTY_FILTERS))).toEqual([...LIVE, ...MORE])
    document.body.innerHTML = renderResults(registry, "ru", EMPTY_FILTERS)
    const live = document.querySelector('[data-shelf="live"]')!
    expect(live.querySelector("h2")!.textContent).toContain("Уже работает в вашем блоге")
    expect(live.querySelector(".shelf-sub")!.textContent).toContain("не с нуля")
    expect([...live.querySelectorAll<HTMLElement>("[data-ext-id]")].every((el) => LIVE.includes(el.dataset.extId!))).toBe(true)
    for (const ext of registry.extensions) expect(ext.rank, ext.id).toBeTypeOf("number")
  })

  it("filters and search keep the same principle: live first, each id once", () => {
    for (const filters of [{ category: "seo" }, { query: "блог" }, { installed: "off" as const }, { status: "beta" as const }]) {
      const list = ids(renderResults(registry, "ru", { ...EMPTY_FILTERS, ...filters }))
      expect(new Set(list).size, JSON.stringify(filters)).toBe(list.length)
      const byId = new Map(registry.extensions.map((e) => [e.id, e]))
      const firstOther = list.findIndex((id) => byId.get(id)!.status !== "stable")
      if (firstOther >= 0) expect(list.slice(firstOther).some((id) => byId.get(id)!.status === "stable"), JSON.stringify(filters)).toBe(false)
      const ranks = list.filter((id) => byId.get(id)!.status !== "stable").map((id) => byId.get(id)!.rank!)
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    }
  })
})

