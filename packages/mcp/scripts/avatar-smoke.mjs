// Spawns the built server over stdio twice: without SEOMEOW_MCP_AVATAR the avatar tools are absent;
// with SEOMEOW_MCP_AVATAR=1 it calls avatar_find_posts and avatar_channel_report against a live channel.
// Usage: npm run build && node packages/mcp/scripts/avatar-smoke.mjs [Channel_Username] ["question"]
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"

const channel = process.argv[2] ?? "Alexandr_Palchikov"
const question = process.argv[3] ?? "атомная станция"
const serverPath = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js")

async function connect(avatar) {
  const env = { ...process.env }
  delete env.SEOMEOW_MCP_AVATAR
  if (avatar) env.SEOMEOW_MCP_AVATAR = "1"
  const client = new Client({ name: "seomeow-avatar-smoke", version: "0.0.0" })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env, stderr: "ignore" }))
  return client
}

const off = await connect(false)
const offTools = (await off.listTools()).tools.map((t) => t.name)
console.log(`## without SEOMEOW_MCP_AVATAR: avatar tools ${offTools.some((n) => n.startsWith("avatar_")) ? "PRESENT (wrong)" : "absent"}`)
await off.close()

const on = await connect(true)
const tools = (await on.listTools()).tools.map((t) => t.name)
console.log(`## with SEOMEOW_MCP_AVATAR=1: ${tools.filter((n) => n.startsWith("avatar_")).join(", ")}`)
const call = async (name, args) => {
  const t0 = Date.now()
  const result = await on.callTool({ name, arguments: args })
  const text = result.content[0]?.text ?? ""
  if (result.isError) throw new Error(`${name} failed: ${text}`)
  return { data: JSON.parse(text), ms: Date.now() - t0 }
}
const found = await call("avatar_find_posts", { channel, question, k: 5 })
console.log(`\n## avatar_find_posts "${question}" (${found.ms} ms, ${found.data.indexed_posts} posts indexed)`)
for (const r of found.data.results) console.log(`- ${r.title} (${r.date}, score ${r.score}) ${r.url}\n  ${r.snippet}`)
console.log(found.data.how_to_answer)
const report = await call("avatar_channel_report", { channel })
console.log(`\n## avatar_channel_report (${report.ms} ms, reused posts)`)
console.log(`posts ${report.data.posts}, ${report.data.period?.from}..${report.data.period?.to}`)
console.log(`tags: ${report.data.themes.tags.slice(0, 6).map((t) => `${t.tag} (${t.posts})`).join(", ")}`)
for (const s of report.data.tone.summary) console.log(`tone: ${s}`)
for (const s of report.data.evolution.summary) console.log(`evolution: ${s}`)
console.log(`resonance: ${report.data.resonance.available ? "available" : report.data.resonance.why}`)
for (const i of report.data.ideas.items.slice(0, 4)) console.log(`idea: ${i.idea} - ${i.why}`)
await on.close()
