import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { validateManifestText } from "@seomeow/registry"
import { beforeEach, describe, expect, it } from "vitest"
import { mockApi } from "../../sdk/test/mock-api.js"
import { createSeoMeowMcpServer } from "../src/server.js"

const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "templates", "extension")

let api: ReturnType<typeof mockApi>
let client: Client

beforeEach(async () => {
  api = mockApi()
  const server = createSeoMeowMcpServer({ fetch: api.fetch, getWithBody: api.getWithBody, templateDir: TEMPLATE_DIR })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: "test", version: "0.0.0" })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
})

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args })
  const content = result.content as { type: string; text: string }[]
  return { text: content[0]?.text ?? "", isError: result.isError === true }
}
const registryIds = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "registry", "index.json"), "utf8")) as {
  extensions: { id: string }[]
}).extensions.map((e) => e.id)
const callJson = async (name: string, args: Record<string, unknown>) => JSON.parse((await call(name, args)).text)

describe("MCP server", () => {
  it("lists the twelve tools with descriptions and input schemas", async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "draft_extension_settings",
        "embed_snippet",
        "get_channel",
        "get_extension",
        "get_extension_setup",
        "get_post",
        "list_extensions",
        "list_posts",
        "list_tags",
        "scaffold_extension",
        "search_posts",
        "validate_manifest",
      ].sort()
    )
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(40)
      expect(tool.inputSchema.type).toBe("object")
    }
  })

  it("get_channel returns channel info with an absolute avatar URL", async () => {
    const data = await callJson("get_channel", { channel: "Demo_Channel" })
    expect(data).toMatchObject({ name: "Demo Channel", subscribers: 1280, image: "https://demo-channel.seomeow.com/cdn/c.jpg" })
  })

  it("list_posts returns canonical URLs and supports tag and featured", async () => {
    const data = await callJson("list_posts", { channel: "@Demo_Channel", size: 2 })
    expect(data.blog).toBe("https://demo-channel.seomeow.com")
    expect(data.posts[0]).toMatchObject({
      url: "https://demo-channel.seomeow.com/post/42-kak-my-zapustili-blog",
      image: "https://demo-channel.seomeow.com/cdn/m/42/p.jpg",
      tags: ["#запуск"],
    })
    await call("list_posts", { channel: "Demo_Channel", tag: "zapusk" })
    await call("list_posts", { channel: "Demo_Channel", featured: true })
    expect(api.calls).toEqual([
      "https://demo-channel.seomeow.com/api/v1/posts?page=0&size=2",
      "https://demo-channel.seomeow.com/api/v1/posts/by-tag/zapusk?page=0&size=10",
      "https://demo-channel.seomeow.com/api/v1/posts/featured",
    ])
  })

  it("get_post returns plain text and resources", async () => {
    const data = await callJson("get_post", { channel: "Demo_Channel", slug: "42-kak-my-zapustili-blog" })
    expect(data.url).toBe("https://demo-channel.seomeow.com/post/42-kak-my-zapustili-blog")
    expect(data.text).toContain("Канал стал сайтом за вечер.")
    expect(data.resources).toEqual([{ type: "image", alt: "Скриншот блога" }])
    expect(data.isAdvertising).toBe(false)
  })

  it("get_post explains a missing post as readable text", async () => {
    const result = await call("get_post", { channel: "Demo_Channel", slug: "nope" })
    expect(result.isError).toBe(true)
    expect(result.text).toBe(
      "Could not get the post: Post not found (HTTP 404). Check the channel username (as in t.me/<username>) or the post slug (from list_posts or search_posts)."
    )
  })

  it("search_posts sends the query and returns highlights with URLs", async () => {
    const data = await callJson("search_posts", { channel: "Demo_Channel", query: "блог", size: 3 })
    expect(api.searches[0]?.body).toEqual({ query: "блог", page: 0, size: 3 })
    expect(data.results[0]).toMatchObject({
      url: "https://demo-channel.seomeow.com/post/42-kak-my-zapustili-blog",
      highlights: ["Как мы запустили <em>блог</em> из Telegram-канала."],
    })
  })

  it("list_tags returns tags with tag page URLs", async () => {
    const data = await callJson("list_tags", { channel: "Demo_Channel" })
    expect(data.tags[1]).toEqual({ type: "OTHER", slug: "seo", displayName: "SEO", url: "https://demo-channel.seomeow.com/tags/seo" })
  })

  it("rejects an invalid channel as readable text", async () => {
    const result = await call("get_channel", { channel: "not a channel" })
    expect(result).toEqual({ isError: true, text: 'Could not get the channel: Not a valid channel username: "not a channel".' })
  })

  it("list_extensions filters the catalog", async () => {
    const all = await callJson("list_extensions", {})
    expect(all.count).toBeGreaterThanOrEqual(12)
    // The status filter: every beta answer is beta (audio2text, the last planned one, went beta on 01.12.2026).
    const beta = await callJson("list_extensions", { status: "beta" })
    expect(beta.extensions.map((e: { id: string }) => e.id)).toEqual(expect.arrayContaining(["audio2text", "rss"]))
    expect(beta.extensions.every((e: { status: string }) => e.status === "beta")).toBe(true)
    const max = await callJson("list_extensions", { query: "max" })
    expect(max.extensions.map((e: { id: string }) => e.id)).toContain("max-export")
    const crossposting = await callJson("list_extensions", { category: "crossposting" })
    expect(crossposting.extensions.every((e: { categories: string[] }) => e.categories.includes("crossposting"))).toBe(true)
  })

  it("get_extension returns a manifest or lists known ids", async () => {
    expect(await callJson("get_extension", { id: "rss" })).toMatchObject({ id: "rss", status: "beta", kind: "builtin" })
    const missing = await call("get_extension", { id: "nope" })
    expect(missing.isError).toBe(true)
    expect(missing.text).toMatch(/^No extension "nope" in the catalog\. Known ids: .*rss/)
  })

  it("validate_manifest accepts the template and lists problems otherwise", async () => {
    const ok = await call("validate_manifest", { manifest: readFileSync(join(TEMPLATE_DIR, "extension.yaml"), "utf8") })
    expect(ok).toEqual({ isError: false, text: "Manifest is valid: my-extension (service, planned)." })
    const bad = await call("validate_manifest", { manifest: "id: Bad_Id\nname: x\nstatus: alpha\n" })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain("/status: must be one of stable, beta, planned")
    expect(bad.text).toContain("/description: required field is missing")
  })

  it("scaffold_extension writes a project whose manifest passes the validator", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "seomeow-scaffold-")), "post-digest")
    const result = await call("scaffold_extension", {
      directory: dir,
      id: "post-digest",
      name: "Post digest",
      description_ru: "Еженедельный дайджест постов канала на почту.",
      author_name: "Acme",
    })
    expect(result.isError).toBe(false)
    expect(result.text).toContain("extension.yaml passes the validator.")
    const manifest = readFileSync(join(dir, "extension.yaml"), "utf8")
    expect(validateManifestText(manifest).manifest).toMatchObject({
      id: "post-digest",
      name: "Post digest",
      author: { name: "Acme" },
      description: { ru: "Еженедельный дайджест постов канала на почту." },
      repo: "https://github.com/your-org/post-digest",
    })
    expect(manifest).toContain("# SeoMeow extension manifest")
    expect(result.text).toContain("- src/app.js")
    expect(existsSync(join(dir, ".gitignore"))).toBe(true)
    expect(existsSync(join(dir, "gitignore"))).toBe(false)
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))).toMatchObject({ name: "post-digest" })
  })

  it("scaffold_extension can pin a local SDK and generate a widget manifest", async () => {
    const server = createSeoMeowMcpServer({ templateDir: TEMPLATE_DIR, sdkDependency: "file:/opt/sdk" })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const local = new Client({ name: "test", version: "0.0.0" })
    await Promise.all([server.connect(b), local.connect(a)])
    const dir = join(mkdtempSync(join(tmpdir(), "seomeow-scaffold-")), "feed-widget")
    const result = await local.callTool({
      name: "scaffold_extension",
      arguments: { directory: dir, id: "feed-widget", name: "Feed widget", kind: "widget" },
    })
    expect(result.isError).not.toBe(true)
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies["@seomeow/sdk"]).toBe("file:/opt/sdk")
    const manifest = validateManifestText(readFileSync(join(dir, "extension.yaml"), "utf8"))
    expect(manifest.errors).toEqual([])
    expect(manifest.manifest).toMatchObject({ kind: "widget", categories: ["embed"], scopes: ["posts:read", "channel:read"] })
    expect(manifest.manifest?.events).toBeUndefined()
  })

  it("scaffold_extension refuses relative paths, bad ids and non-empty directories", async () => {
    expect((await call("scaffold_extension", { directory: "rel/dir", id: "x-y", name: "X" })).text).toContain(
      "directory must be an absolute path"
    )
    const dir = mkdtempSync(join(tmpdir(), "seomeow-scaffold-"))
    expect((await call("scaffold_extension", { directory: dir, id: "Bad_Id", name: "X" })).text).toContain('id "Bad_Id" is invalid')
    writeFileSync(join(dir, "keep.txt"), "x")
    const busy = await call("scaffold_extension", { directory: dir, id: "x-y", name: "X" })
    expect(busy).toMatchObject({ isError: true })
    expect(busy.text).toContain("is not empty")
  })

  it("embed_snippet returns code for each variant", async () => {
    const script = await call("embed_snippet", { channel: "Demo_Channel", limit: 3, theme: "dark" })
    expect(script.text).toContain('data-channel="Demo_Channel"')
    expect(script.text).toContain('data-limit="3"')
    expect(script.text).toContain("https://cdn.jsdelivr.net/npm/@seomeow/embed@0.1.0/dist/seomeow-embed.js")
    expect((await call("embed_snippet", { channel: "Demo_Channel", variant: "component" })).text).toContain(
      '<seomeow-feed channel="Demo_Channel" limit="5" theme="auto" lang="ru"></seomeow-feed>'
    )
    expect((await call("embed_snippet", { channel: "Demo_Channel", variant: "iframe", lang: "en" })).text).toContain(
      "iframe.html?channel=Demo_Channel&limit=5&theme=auto&lang=en"
    )
    expect((await call("embed_snippet", { channel: "Demo_Channel", variant: "nextjs" })).text).toContain('import("@seomeow/embed")')
    expect((await call("embed_snippet", { channel: '"><script>' })).isError).toBe(true)
  })

  it("embed_snippet carries a <noscript> link to the blog for crawlers without JavaScript", async () => {
    const script = (await call("embed_snippet", { channel: "Demo_Channel" })).text
    expect(script).toContain('<noscript>\n  <a href="https://demo-channel.seomeow.com">Все посты канала</a>\n</noscript>')
    expect(script).not.toMatch(/nofollow/)
    expect(script).not.toContain("integrity=")
    const en = (await call("embed_snippet", { channel: "Demo_Channel", variant: "component", lang: "en" })).text
    expect(en).toContain(">All channel posts</a>")
  })

  it("get_extension_setup returns steps, the dashboard link, the settings schema and defaults", async () => {
    const insights = await callJson("get_extension_setup", { id: "insights", channel: "Demo_Channel" })
    expect(insights).toMatchObject({
      id: "insights",
      status: "beta",
      how: "auto",
      can_change_via_mcp: false,
      default_settings: { digest_frequency: "every_2_months", dashboard_hints: true, recommendations: true },
    })
    expect(insights.settings_schema.properties.digest_frequency.oneOf).toHaveLength(3)
    expect(insights.next_steps.join(" ")).toContain("draft_extension_settings")
    expect(insights.steps.join(" ")).toContain("/digest off")

    const rss = await callJson("get_extension_setup", { id: "rss", channel: "Demo_Channel", lang: "en" })
    expect(rss.name).toBe("RSS")
    expect(rss.dashboard_url).toBe("https://demo-channel.seomeow.com/dashboard/extensions")
    expect(rss.channel_links[0]).toEqual({ label: "RSS", url: "https://demo-channel.seomeow.com/rss" })
    expect(rss.channel_links.map((l: { url: string }) => l.url)).toContain("https://demo-channel.seomeow.com/feed.json")
    expect(rss.how).toBe("dashboard")
    expect(rss.default_settings).toEqual({ limit: 20, full_content: true })
    expect(rss.steps[0]).toMatch(/^RSS is a feed of the blog's new posts/)
    expect(rss.next_steps.join(" ")).toContain("draft_extension_settings")

    const sitemap = await callJson("get_extension_setup", { id: "sitemap" })
    expect(sitemap).toMatchObject({ how: "auto", dashboard_url: null, channel_links: [] })
    expect(sitemap.steps[0]).toMatch(/^Подключи Telegram-канал/)
    // Core: the chat says it is always on, and the blog's three files to check.
    expect(sitemap.summary).toMatch(/^Основа, всегда включено/)
    const core = await callJson("get_extension_setup", { id: "sitemap", channel: "Demo_Channel" })
    expect(core.channel_links.map((l: { url: string }) => l.url)).toEqual([
      "https://demo-channel.seomeow.com/sitemap.xml",
      "https://demo-channel.seomeow.com/sitemap-archive.xml",
      "https://demo-channel.seomeow.com/robots.txt",
    ])
    const ads = await callJson("get_extension_setup", { id: "ads-erid", lang: "en" })
    expect(ads.summary).toMatch(/^Core, always on/)
    expect(ads.steps.join(" ")).toContain("not published on the blog")

    for (const ext of registryIds) {
      const result = await call("get_extension_setup", { id: ext })
      expect(result.isError, ext).toBe(false)
      expect(JSON.parse(result.text).steps.length, ext).toBeGreaterThan(0)
    }
    const missing = await call("get_extension_setup", { id: "nope" })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain("Known ids")
  })

  it("draft_extension_settings fills defaults, lists problems readably, and explains extensions without settings", async () => {
    const ok = await callJson("draft_extension_settings", { id: "insights", settings: { digest_frequency: "monthly" } })
    expect(ok).toMatchObject({
      valid: true,
      settings: { digest_frequency: "monthly", dashboard_hints: true, recommendations: true },
    })
    expect(ok.apply).toContain("Beta: the settings form in the SeoMeow dashboard is launching")
    // Any planned extension (translate went beta on 01.12.2026); none left means nothing to check here.
    const plannedId = (await callJson("list_extensions", { status: "planned" })).extensions[0]?.id as string | undefined
    if (plannedId) {
      const planned = await callJson("draft_extension_settings", { id: plannedId, settings: {} })
      expect(planned.apply).toContain("not live yet")
    }

    const bad = await call("draft_extension_settings", { id: "insights", settings: { digest_frequency: "weekly", colour: "red" } })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain("/digest_frequency: must be one of every_2_months, monthly, off")
    expect(bad.text).toContain("/colour: unknown field")
    expect(bad.text).toContain("Known fields: digest_frequency, dashboard_hints, recommendations")
    expect(bad.text).not.toMatch(/must be "monthly"/)

    const translate = await call("draft_extension_settings", { id: "translate", settings: {} })
    expect(translate.isError).toBe(true)
    expect(translate.text).toContain("/languages: required field is missing")

    const rss = await callJson("draft_extension_settings", { id: "rss", settings: { limit: 10, full_content: false } })
    expect(rss).toMatchObject({ valid: true, settings: { limit: 10, full_content: false } })
    const tooMany = await call("draft_extension_settings", { id: "rss", settings: { limit: 51 } })
    expect(tooMany.isError).toBe(true)
    expect(tooMany.text).toContain("/limit")

    const none = await call("draft_extension_settings", { id: "sitemap", settings: { a: 1 } })
    expect(none).toMatchObject({ isError: false })
    expect(none.text).toContain("has no settings")
  })

  it("scaffold_extension from_id starts from a catalog extension", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "seomeow-scaffold-")), "my-rss")
    const result = await call("scaffold_extension", { directory: dir, id: "my-rss", name: "My RSS", from_id: "rss", author_github: "@dev-one" })
    expect(result.isError).toBe(false)
    const manifest = readFileSync(join(dir, "extension.yaml"), "utf8")
    expect(validateManifestText(manifest).manifest).toMatchObject({ forked_from: "rss", author: { github: "dev-one" }, kind: "service" })
    expect((await call("scaffold_extension", { directory: dir + "-2", id: "x-y", name: "X", from_id: "nope" })).text).toContain(
      'No extension "nope"'
    )
  })

  it("rejects bad arguments through the input schema", async () => {
    const result = await call("list_posts", { channel: "Demo_Channel", size: 500 })
    expect(result.isError).toBe(true)
  })
})
