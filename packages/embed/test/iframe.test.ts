// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SeoMeowFeed } from "../src/index.js"

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "public", "iframe.html"), "utf8")
const source = html.match(/function allowedChannel\(value\) \{[\s\S]*?\n  \}\n/)?.[0] ?? ""
const allowedChannel = new Function("ALLOWED_HOSTS", `${source}; return allowedChannel`)([]) as (value: string) => boolean

describe("iframe.html shows SeoMeow blogs only", () => {
  it.each(["Demo_Channel", "@Demo_Channel", "https://t.me/Demo_Channel", "t.me/Demo_Channel", "demo-channel.seomeow.com", "https://demo-channel.seomeow.com/post/1", " Demo_Channel "])(
    "accepts %s",
    (channel) => expect(allowedChannel(channel)).toBe(true),
  )

  it.each([
    "evil.example",
    "https://evil.example",
    "http://demo.seomeow.com",
    "https://demo.seomeow.com.evil.example",
    "https://evilseomeow.com",
    "seomeow.com.evil.example",
    "https://demo.seomeow.com@evil.example",
    "demo.seomeow.com@evil.example",
    "https://evil.example\\@demo.seomeow.com",
    "evil.example\\@demo.seomeow.com",
    "evil.example/.seomeow.com",
    "evil.example#.seomeow.com",
    "https://",
    "127.0.0.1",
  ])("refuses %s", (channel) => expect(allowedChannel(channel)).toBe(false))
})

describe("<seomeow-feed> with a hostile API", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("never puts a non-http link or markup from the API into the page", async () => {
    const evil = `"><img src=x onerror=alert(1)>`
    const channel = { name: evil, subscribers: 1, baseLink: "javascript:alert(1)", tgLink: "javascript:alert(2)", image: "javascript:alert(3)" }
    const posts = { posts: [{ slug: `../../${evil}`, title: evil, summary: evil, description: evil, lastModifiedAt: evil, previewImage: evil, tags: [] }] }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        Response.json(String(input).endsWith("/channel") ? channel : String(input).endsWith("/extensions") ? { embed: { enabled: true } } : posts),
      ),
    )
    document.body.innerHTML = ""
    const feed = document.createElement("seomeow-feed") as SeoMeowFeed
    feed.setAttribute("channel", "Demo_Channel")
    document.body.append(feed)
    await feed.load()
    const root = feed.shadowRoot!
    expect(root.querySelector("img[src=x]")).toBeNull()
    expect(root.querySelector("script")).toBeNull()
    const hrefs = [...root.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "")
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) expect(href).toMatch(/^https:\/\/demo-channel\.seomeow\.com(\/|$)/)
    expect(root.querySelector(".subscribe")).toBeNull()
    expect(root.querySelector(".title")?.textContent).toBe(evil)
  })
})
