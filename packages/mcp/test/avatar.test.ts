import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { describe, expect, it } from "vitest"
import { fixtureBlogFetch } from "../../../extensions/avatar/src/fixtures.js"
import { createSeoMeowMcpServer } from "../src/server.js"

const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "templates", "extension")

async function connect(avatar: boolean | undefined, calls: string[] = []) {
  const server = createSeoMeowMcpServer({ fetch: fixtureBlogFetch({ calls }), templateDir: TEMPLATE_DIR, avatar })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: "test", version: "0.0.0" })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { text: string }[])[0]?.text ?? ""
    return { text, isError: result.isError === true, json: () => JSON.parse(text) }
  }
  return { client, call }
}

describe("avatar MCP tools (beta, behind a flag)", () => {
  it("are absent unless the server is started with the avatar option", async () => {
    for (const flag of [undefined, false]) {
      const { client } = await connect(flag)
      const names = (await client.listTools()).tools.map((t) => t.name)
      expect(names.some((n) => n.startsWith("avatar_"))).toBe(false)
    }
    const { client } = await connect(true)
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(["avatar_find_posts", "avatar_channel_report"]))
  })

  it("avatar_find_posts returns the best posts with text and URLs, ads left out, and reuses the posts", async () => {
    const calls: string[] = []
    const { call } = await connect(true, calls)
    const r = (await call("avatar_find_posts", { channel: "demo-avatar.seomeow.com", question: "как продвигать блог", k: 3 })).json()
    expect(r.indexed_posts).toBe(13)
    expect(r.left_out).toEqual({ ads: 2, hidden: 1, failed: 0 })
    expect(r.results[0]).toMatchObject({ slug: "106-prodvizhenie-bloga", url: "https://demo-avatar.seomeow.com/post/106-prodvizhenie-bloga" })
    expect(r.results[0].text).toMatch(/без бюджета/)
    expect(r.how_to_answer).toMatch(/only from these posts/)
    const fetched = calls.length
    const none = (await call("avatar_find_posts", { channel: "demo-avatar.seomeow.com", question: "квартира ипотека" })).json()
    expect(none.results).toEqual([])
    expect(none.how_to_answer).toMatch(/no answer/)
    expect(calls.length).toBe(fetched)
  })

  it("avatar_channel_report computes the report from the posts; views are not available here", async () => {
    const { call } = await connect(true)
    const r = (await call("avatar_channel_report", { channel: "demo-avatar.seomeow.com", reports: ["themes", "evolution", "resonance", "ideas"] })).json()
    expect(r.posts).toBe(13)
    expect(r.themes.tags[0].tag).toBe("#блог")
    expect(r.evolution.faded_tags.map((t: { tag: string }) => t.tag)).toContain("#кофе")
    expect(r.resonance.available).toBe(false)
    expect(r.ideas.items.length).toBeGreaterThan(0)
    expect(r.tone).toBeUndefined()
  })

  it("refuses a host that is not a SeoMeow blog, like every channel tool", async () => {
    const { call } = await connect(true)
    const r = await call("avatar_find_posts", { channel: "http://169.254.169.254", question: "x" })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/not a SeoMeow blog/)
  })
})
