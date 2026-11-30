// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mockApi } from "../../sdk/test/mock-api.js"
import { SeoMeowFeed } from "../src/index.js"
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

