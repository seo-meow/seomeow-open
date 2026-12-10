import { describe, expect, it } from "vitest"
import { createClient } from "../src/index.js"

// Hits the real API. Run with: SEOMEOW_LIVE=1 npm test
const LIVE = process.env.SEOMEOW_LIVE === "1"
const CHANNEL = process.env.SEOMEOW_LIVE_CHANNEL ?? "Alexandr_Palchikov"

describe.skipIf(!LIVE)(`live API: ${CHANNEL}`, () => {
  const client = createClient(CHANNEL)

  it("reads the channel", async () => {
    const channel = await client.getChannel()
    expect(channel.baseLink).toBe(client.baseUrl)
    expect(channel.tgChannelName.toLowerCase()).toBe(CHANNEL.toLowerCase())
    expect(channel.subscribers).toBeGreaterThan(0)
  })

  it("reads posts, a post, its resources and tags", async () => {
    const page = await client.listPosts({ page: 0, size: 2 })
    expect(page.posts.length).toBeGreaterThan(0)
    const first = page.posts[0]!
    const post = await client.getPost(first.slug)
    expect(post.slug).toBe(first.slug)
    expect(Array.isArray((await client.getPostResources(first.slug)).resources)).toBe(true)
    expect(Array.isArray((await client.listTags()).tags)).toBe(true)
    const pageResponse = await fetch(client.postUrl(first.slug))
    expect(pageResponse.status).toBe(200)
  })

  it("searches through the Node transport", async () => {
    const result = await client.searchPosts({ query: "SeoMeow", page: 0, size: 3 })
    expect(Array.isArray(result.page)).toBe(true)
  })
})
