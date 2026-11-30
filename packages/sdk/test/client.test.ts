import { describe, expect, it } from "vitest"
import { contentToText, createClient, type PostDetails, SeoMeowClient, SeoMeowError } from "../src/index.js"
import { fixture, mockApi } from "./mock-api.js"

describe("SeoMeowClient", () => {
  it("derives the blog base URL from the channel username", () => {
    expect(createClient("Demo_Channel").baseUrl).toBe("https://demo-channel.seomeow.com")
  })

  it("reads channel, posts, post, resources, featured, by-tag and tags", async () => {
    const api = mockApi()
    const client = new SeoMeowClient({ channel: "Demo_Channel", fetch: api.fetch })

    expect(await client.getChannel()).toEqual(fixture("channel"))
    expect((await client.listPosts({ page: 0, size: 2 })).posts).toHaveLength(2)
    expect((await client.getPost("42-kak-my-zapustili-blog")).readTime).toBe(1)
    expect((await client.getPostResources("42-kak-my-zapustili-blog")).resources[0]?.type).toBe("ImageResource")
    expect((await client.listFeaturedPosts()).totalPosts).toBe(42)
    expect((await client.listPostsByTag("zapusk", { size: 1 })).posts[0]?.slug).toBe("42-kak-my-zapustili-blog")
    expect((await client.listTags()).tags.map((t) => t.slug)).toEqual(["zapusk", "seo"])

    expect(api.calls).toEqual([
      "https://demo-channel.seomeow.com/api/v1/channel",
      "https://demo-channel.seomeow.com/api/v1/posts?page=0&size=2",
      "https://demo-channel.seomeow.com/api/v1/posts/42-kak-my-zapustili-blog",
      "https://demo-channel.seomeow.com/api/v1/posts/42-kak-my-zapustili-blog/resources",
      "https://demo-channel.seomeow.com/api/v1/posts/featured",
      "https://demo-channel.seomeow.com/api/v1/posts/by-tag/zapusk?size=1",
      "https://demo-channel.seomeow.com/api/v1/tags",
    ])
  })

  it("searches with a JSON body through the getWithBody transport", async () => {
    const api = mockApi()
    const client = new SeoMeowClient({ channel: "Demo_Channel", fetch: api.fetch, getWithBody: api.getWithBody })
    const result = await client.searchPosts({ query: "блог", page: 0, size: 5 })
    expect(result.page[0]?.highlights[0]).toContain("<em>блог</em>")
    expect(api.searches).toEqual([
      { url: "https://demo-channel.seomeow.com/api/v1/posts/search", body: { query: "блог", page: 0, size: 5 } },
    ])
  })

  it("turns API problems into SeoMeowError with status", async () => {
    const client = new SeoMeowClient({ channel: "Demo_Channel", fetch: mockApi().fetch })
    const error = await client.getPost("missing").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SeoMeowError)
    expect(error).toMatchObject({ status: 404, message: "Post not found (HTTP 404)" })
  })

  it("reports non-JSON answers, network failures and timeouts readably", async () => {
    const html = new SeoMeowClient({
      channel: "x",
      fetch: (async () => new Response("<html>", { status: 502 })) as typeof fetch,
    })
    await expect(html.getChannel()).rejects.toThrow("Unexpected non-JSON response (HTTP 502)")

    const offline = new SeoMeowClient({
      channel: "x",
      fetch: (async () => {
        throw new TypeError("fetch failed")
      }) as typeof fetch,
    })
    await expect(offline.getChannel()).rejects.toThrow("Request to https://x.seomeow.com/api/v1/channel failed: fetch failed")

    const slow = new SeoMeowClient({
      channel: "x",
      timeoutMs: 20,
      fetch: ((_: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
        })) as typeof fetch,
    })
    await expect(slow.getChannel()).rejects.toThrow("timed out after 20 ms")
  })

  it("builds post and asset URLs", () => {
    const client = createClient("Demo_Channel")
    expect(client.postUrl("42-x")).toBe("https://demo-channel.seomeow.com/post/42-x")
    expect(client.assetUrl("/cdn/c.jpg")).toBe("https://demo-channel.seomeow.com/cdn/c.jpg")
  })
})

describe("contentToText", () => {
  it("flattens the content tree into paragraphs", () => {
    const post = fixture<PostDetails>("post")
    expect(contentToText(post.content)).toBe(
      "Как мы запустили блог из Telegram-канала.\n\nКанал стал сайтом за вечер. SeoMeow"
    )
  })
})
