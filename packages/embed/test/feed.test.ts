// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mockApi } from "../../sdk/test/mock-api.js"
import { SeoMeowFeed } from "../src/index.js"
import { embedEnabled } from "../src/feed.js"
import { autoInit } from "../src/auto.js"

let api: ReturnType<typeof mockApi>

beforeEach(() => {
  api = mockApi()
  vi.stubGlobal("fetch", vi.fn(api.fetch))
  document.body.innerHTML = ""
})
afterEach(() => vi.unstubAllGlobals())

async function mount(attrs: Record<string, string>): Promise<SeoMeowFeed> {
  const feed = document.createElement("seomeow-feed") as SeoMeowFeed
  for (const [k, v] of Object.entries(attrs)) feed.setAttribute(k, v)
  const loaded = new Promise((resolve) => {
    feed.addEventListener("seomeow:load", resolve, { once: true })
    feed.addEventListener("seomeow:error", resolve, { once: true })
    feed.addEventListener("seomeow:disabled", resolve, { once: true })
  })
  document.body.append(feed)
  await feed.load()
  await loaded
  return feed
}

const shadow = (feed: SeoMeowFeed) => feed.shadowRoot!

describe("<seomeow-feed>", () => {
  it("is registered as a custom element", () => {
    expect(customElements.get("seomeow-feed")).toBe(SeoMeowFeed)
  })

  it("renders cards with canonical links, dates, images and a Telegram link", async () => {
    const feed = await mount({ channel: "Demo_Channel", limit: "2", lang: "ru" })
    const root = shadow(feed)
    const links = [...root.querySelectorAll<HTMLAnchorElement>("a.link")]
    expect(links.map((a) => a.href)).toEqual([
      "https://demo-channel.seomeow.com/post/42-kak-my-zapustili-blog",
      "https://demo-channel.seomeow.com/post/41-tri-oshibki-v-seo",
    ])
    expect(links[0]?.target).toBe("_blank")
    expect(links[0]?.rel).toBe("noopener")
    expect(root.querySelector("img.cover")?.getAttribute("src")).toBe("https://demo-channel.seomeow.com/cdn/m/42/p.jpg")
    expect(root.querySelectorAll("img.cover")).toHaveLength(1)
    expect(root.querySelector("img.avatar")?.getAttribute("loading")).toBe("lazy")
    expect(root.querySelector("time")?.getAttribute("datetime")).toBe("2026-11-20T10:15:00Z")
    expect(root.querySelector<HTMLAnchorElement>("a.subscribe")?.href).toBe("https://t.me/Demo_Channel")
    expect(root.querySelector("a.subscribe")?.textContent).toBe("Подписаться в Telegram")
    expect(root.querySelector("section")?.getAttribute("aria-label")).toBe("Посты канала: Demo Channel")
    expect(api.calls).toContain("https://demo-channel.seomeow.com/api/v1/posts?page=0&size=2")
  })

  it("respects limit and lang=en", async () => {
    const feed = await mount({ channel: "Demo_Channel", limit: "1", lang: "en" })
    expect(shadow(feed).querySelectorAll("article")).toHaveLength(1)
    expect(shadow(feed).querySelector("a.subscribe")?.textContent).toBe("Subscribe on Telegram")
    expect(shadow(feed).querySelector(".meta")?.textContent).toBe("1,280 subscribers")
  })

  it("renders API text as text, never as HTML", async () => {
    const feed = await mount({ channel: "Demo_Channel", limit: "2" })
    const title = shadow(feed).querySelectorAll("a.link")[1]
    expect(title?.textContent).toBe("Три ошибки в SEO <для> новичков & профи")
    expect(shadow(feed).querySelector("для")).toBeNull()
  })

  it("never sends cookies", async () => {
    await mount({ channel: "Demo_Channel" })
    const init = vi.mocked(fetch).mock.calls[0]?.[1]
    expect(init?.credentials).toBe("omit")
  })

  it("defaults theme to auto and keeps an explicit theme", async () => {
    expect((await mount({ channel: "Demo_Channel" })).getAttribute("theme")).toBe("auto")
    expect((await mount({ channel: "Demo_Channel", theme: "dark" })).getAttribute("theme")).toBe("dark")
  })

  it("shows a readable status on errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })))
    const feed = await mount({ channel: "no-such-channel", lang: "en" })
    const status = shadow(feed).querySelector('[role="status"]')
    expect(status?.querySelector("span")?.textContent).toBe("Could not load the channel's posts.")
  })

  it("offers Try again after a network error and reloads on click", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 503 }))
    vi.stubGlobal("fetch", fetchMock)
    const feed = await mount({ channel: "Demo_Channel", lang: "en" })
    const retry = shadow(feed).querySelector<HTMLButtonElement>("button.retry")
    expect(retry?.textContent).toBe("Try again")
    const calls = fetchMock.mock.calls.length
    const failed = new Promise((resolve) => feed.addEventListener("seomeow:error", resolve, { once: true }))
    retry?.click()
    expect(shadow(feed).querySelector('[role="status"]')?.getAttribute("aria-busy")).toBe("true")
    await failed
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
  })
})

/**
 * The public API of two blogs on their own subdomains, each with its own posts, and the
 * extensions answer each blog gives (`null` = the server has no extensions API: 404).
 */
function twoBlogs(extensions: Record<string, unknown | null | "error">) {
  const posts = (host: string, n: number) => ({
    posts: Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      slug: `${host.split(".")[0]}-post-${i + 1}`,
      title: `${host} post ${i + 1}`,
      summary: "s",
      description: "d",
      lastModifiedAt: "2026-11-20T10:15:00Z",
    })),
  })
  const calls: string[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    calls.push(url.href)
    const host = url.hostname
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    if (url.pathname === "/api/v1/channel") {
      return json({ name: `Blog ${host}`, subscribers: 10, baseLink: `https://${host}`, tgLink: null, image: null })
    }
    if (url.pathname === "/api/v1/posts") return json(posts(host, 3))
    if (url.pathname === "/api/v1/extensions") {
      const answer = extensions[host]
      if (answer === "error") throw new TypeError("network")
      return answer === null || answer === undefined ? json({ title: "Not Found" }, 404) : json(answer)
    }
    return json({}, 404)
  })
  vi.stubGlobal("fetch", fetchMock)
  return { calls, fetchMock }
}

describe("<seomeow-feed> on every author's subdomain, embed on and off", () => {
  const ON = { embed: { enabled: true, public: {} }, sitemap: { enabled: true, public: {} } }
  const OFF = { sitemap: { enabled: true, public: {} } }

  it("shows each channel's own posts and links to that channel's canonical pages", async () => {
    const { calls } = twoBlogs({ "alpha.seomeow.com": ON, "beta.seomeow.com": ON })
    const a = await mount({ channel: "alpha.seomeow.com", limit: "2" })
    const b = await mount({ channel: "https://beta.seomeow.com", limit: "2" })
    const hrefs = (feed: SeoMeowFeed) => [...shadow(feed).querySelectorAll<HTMLAnchorElement>("a.link")].map((l) => l.href)
    expect(hrefs(a)).toEqual(["https://alpha.seomeow.com/post/alpha-post-1", "https://alpha.seomeow.com/post/alpha-post-2"])
    expect(hrefs(b)).toEqual(["https://beta.seomeow.com/post/beta-post-1", "https://beta.seomeow.com/post/beta-post-2"])
    expect(calls).toContain("https://alpha.seomeow.com/api/v1/extensions")
    expect(calls).toContain("https://beta.seomeow.com/api/v1/extensions")
    expect(calls.filter((u) => u.includes("alpha")).every((u) => u.startsWith("https://alpha.seomeow.com/"))).toBe(true)
  })

  it("links are plain crawlable <a href> to canonical pages, never nofollow", async () => {
    twoBlogs({ "alpha.seomeow.com": ON })
    const feed = await mount({ channel: "alpha.seomeow.com" })
    const links = [...shadow(feed).querySelectorAll<HTMLAnchorElement>("a")]
    expect(links.length).toBeGreaterThan(3)
    for (const link of links) {
      expect(link.getAttribute("href")).toMatch(/^https:\/\//)
      expect(link.rel).not.toMatch(/nofollow|ugc|sponsored/)
    }
  })

  it("turned off by the author: a quiet line with a link to the blog, no posts, no error", async () => {
    twoBlogs({ "alpha.seomeow.com": OFF, "beta.seomeow.com": ON })
    const errors: Event[] = []
    const off = document.createElement("seomeow-feed") as SeoMeowFeed
    off.addEventListener("seomeow:error", (e) => errors.push(e))
    const a = await mount({ channel: "alpha.seomeow.com", lang: "ru" })
    const root = shadow(a)
    expect(root.querySelector(".status.off span")?.textContent).toBe("Лента отключена автором.")
    const link = root.querySelector<HTMLAnchorElement>(".status.off a")
    expect(link?.href).toBe("https://alpha.seomeow.com/")
    expect(link?.textContent).toBe("Открыть блог «Blog alpha.seomeow.com» →")
    expect(root.querySelectorAll("article")).toHaveLength(0)
    expect(root.querySelector("button.retry")).toBeNull()
    expect(errors).toHaveLength(0)
    // The other channel on the same page is not affected.
    const b = await mount({ channel: "beta.seomeow.com" })
    expect(shadow(b).querySelectorAll("article")).toHaveLength(3)
  })

  it("turned off in English, and when the channel info cannot be read", async () => {
    twoBlogs({ "alpha.seomeow.com": OFF })
    const feed = await mount({ channel: "alpha.seomeow.com", lang: "en" })
    expect(shadow(feed).querySelector(".status.off span")?.textContent).toBe("The author has turned this feed off.")
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith("/extensions") ? new Response("{}", { status: 200 }) : new Response("{}", { status: 503 })
      )
    )
    const bare = await mount({ channel: "alpha.seomeow.com", lang: "en" })
    const link = shadow(bare).querySelector<HTMLAnchorElement>(".status.off a")
    expect(link?.href).toBe("https://alpha.seomeow.com/")
    expect(link?.textContent).toBe("Open the blog →")
  })

  it("keeps the feed when the server has no extensions API (404), on a network error or a malformed answer", async () => {
    twoBlogs({ "alpha.seomeow.com": null, "beta.seomeow.com": "error", "gamma.seomeow.com": ["embed"] })
    for (const channel of ["alpha.seomeow.com", "beta.seomeow.com", "gamma.seomeow.com"]) {
      const feed = await mount({ channel })
      expect(shadow(feed).querySelectorAll("article")).toHaveLength(3)
    }
  })

  it("off, on, off again: every load reads the current state", async () => {
    const state: Record<string, unknown> = { "alpha.seomeow.com": OFF }
    twoBlogs(state)
    const feed = await mount({ channel: "alpha.seomeow.com" })
    expect(shadow(feed).querySelector(".status.off")).not.toBeNull()
    state["alpha.seomeow.com"] = ON
    await feed.load()
    expect(shadow(feed).querySelectorAll("article")).toHaveLength(3)
    state["alpha.seomeow.com"] = OFF
    await feed.load()
    expect(shadow(feed).querySelector(".status.off")).not.toBeNull()
  })

  it("embedEnabled reads only a well-formed answer as off", () => {
    expect(embedEnabled({ embed: { enabled: true } })).toBe(true)
    expect(embedEnabled({})).toBe(false)
    expect(embedEnabled({ embed: { enabled: false } })).toBe(false)
    expect(embedEnabled({ embed: true })).toBe(false)
    expect(embedEnabled(null)).toBe(true)
    expect(embedEnabled([])).toBe(true)
    expect(embedEnabled("x")).toBe(true)
  })
})

describe("script tag auto-init", () => {
  it("inserts a feed after the script with data-* attributes", () => {
    const script = document.createElement("script")
    Object.assign(script.dataset, { channel: "Demo_Channel", limit: "3", theme: "dark", lang: "en" })
    document.body.append(script)
    const feed = autoInit(script)
    expect(script.nextElementSibling).toBe(feed)
    expect(feed?.getAttribute("channel")).toBe("Demo_Channel")
    expect(feed?.getAttribute("limit")).toBe("3")
    expect(feed?.getAttribute("theme")).toBe("dark")
  })

  it("renders into data-target when given, and does nothing without data-channel", () => {
    document.body.innerHTML = '<div id="news"></div>'
    const script = document.createElement("script")
    Object.assign(script.dataset, { channel: "Demo_Channel", target: "#news" })
    document.body.append(script)
    expect(autoInit(script)?.parentElement?.id).toBe("news")
    expect(autoInit(document.createElement("script"))).toBeNull()
  })
})

