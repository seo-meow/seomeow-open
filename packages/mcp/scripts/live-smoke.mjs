// Spawns the built server over stdio and calls every read tool against a live channel.
// Usage: npm run build && node packages/mcp/scripts/live-smoke.mjs [Channel_Username]
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"

const channel = process.argv[2] ?? "Alexandr_Palchikov"
const serverPath = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js")
const client = new Client({ name: "seomeow-live-smoke", version: "0.0.0" })
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env }, stderr: "ignore" }))

const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args })
  const text = result.content[0]?.text ?? ""
  if (result.isError) throw new Error(`${name} failed: ${text}`)
  return text
}
const show = (label, value) => console.log(`\n## ${label}\n${value}`)

const { tools } = await client.listTools()
show("tools", tools.map((t) => t.name).join(", "))

const info = JSON.parse(await call("get_channel", { channel }))
show("get_channel", `${info.name} | ${info.baseLink} | ${info.subscribers} subscribers | ${info.tgLink}`)

const posts = JSON.parse(await call("list_posts", { channel, size: 3 }))
show("list_posts", `${posts.totalPosts} posts total\n${posts.posts.map((p) => `- ${p.title} → ${p.url}`).join("\n")}`)

const post = JSON.parse(await call("get_post", { channel, slug: posts.posts[0].slug }))
show("get_post", `${post.title} | created ${post.createdAt} | ${post.readTimeMinutes} min | ${post.text.length} chars of text | resources: ${post.resources.length}`)

const found = JSON.parse(await call("search_posts", { channel, query: "SeoMeow", size: 3 }))
show("search_posts \"SeoMeow\"", found.results.map((r) => `- ${r.title} → ${r.url}`).join("\n") || "(no results)")

const tags = JSON.parse(await call("list_tags", { channel }))
show("list_tags", `${tags.tags.length} tags, e.g. ${tags.tags.slice(0, 5).map((t) => t.displayName).join(", ")}`)

const ext = JSON.parse(await call("list_extensions", { status: "stable" }))
show("list_extensions status=stable", ext.extensions.map((e) => e.id).join(", "))

const rss = JSON.parse(await call("get_extension", { id: "rss" }))
show("get_extension rss", `${rss.name}: ${rss.status}, ${rss.description.en}`)

show("embed_snippet", await call("embed_snippet", { channel, limit: 3 }))

const dir = join(mkdtempSync(join(tmpdir(), "seomeow-smoke-")), "post-digest")
show("scaffold_extension", await call("scaffold_extension", { directory: dir, id: "post-digest", name: "Post digest" }))

await client.close()
