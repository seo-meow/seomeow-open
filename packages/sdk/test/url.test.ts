import { describe, expect, it } from "vitest"
import { channelBaseUrl, channelSubdomain, postUrl, resolveUrl, SeoMeowError, tagUrl } from "../src/index.js"

describe("channelSubdomain", () => {
  it("lowercases and turns underscores into hyphens", () => {
    expect(channelSubdomain("Alexandr_Palchikov")).toBe("alexandr-palchikov")
    expect(channelSubdomain("@Alexandr_Palchikov")).toBe("alexandr-palchikov")
    expect(channelSubdomain("https://t.me/Alexandr_Palchikov")).toBe("alexandr-palchikov")
  })
  it("rejects garbage", () => {
    expect(() => channelSubdomain("not a channel")).toThrow(SeoMeowError)
    expect(() => channelSubdomain("")).toThrow(SeoMeowError)
  })
})

describe("channelBaseUrl", () => {
  it.each([
    ["Alexandr_Palchikov", "https://alexandr-palchikov.seomeow.com"],
    ["@Alexandr_Palchikov", "https://alexandr-palchikov.seomeow.com"],
    ["t.me/Alexandr_Palchikov", "https://alexandr-palchikov.seomeow.com"],
    ["https://t.me/Alexandr_Palchikov", "https://alexandr-palchikov.seomeow.com"],
    ["alexandr-palchikov.seomeow.com", "https://alexandr-palchikov.seomeow.com"],
    ["https://alexandr-palchikov.seomeow.com/post/1-x?y=1", "https://alexandr-palchikov.seomeow.com"],
    ["https://blog.example.com/", "https://blog.example.com"],
    ["http://localhost:3000", "http://localhost:3000"],
  ])("%s → %s", (input, expected) => {
    expect(channelBaseUrl(input)).toBe(expected)
  })
})

describe("url helpers", () => {
  const base = "https://demo-channel.seomeow.com"
  it("resolves relative asset paths against the blog", () => {
    expect(resolveUrl(base, "/cdn/c.jpg")).toBe("https://demo-channel.seomeow.com/cdn/c.jpg")
    expect(resolveUrl(`${base}/`, "/cdn/c.jpg")).toBe("https://demo-channel.seomeow.com/cdn/c.jpg")
    expect(resolveUrl(base, "https://cdn.example.com/x.png")).toBe("https://cdn.example.com/x.png")
  })
  it("builds canonical post and tag pages", () => {
    expect(postUrl(base, "42-kak-my-zapustili-blog")).toBe(`${base}/post/42-kak-my-zapustili-blog`)
    expect(tagUrl(`${base}/`, "seo")).toBe(`${base}/tags/seo`)
  })
})

describe("url helpers on hostile input (CodeQL js/polynomial-redos)", () => {
  const timed = (fn: () => unknown) => {
    const started = performance.now()
    try {
      fn()
    } catch {
      // rejecting is fine; only the time matters here
    }
    return performance.now() - started
  }

  it("trims any number of trailing slashes in linear time", () => {
    const slashes = "/".repeat(200_000)
    expect(postUrl(`https://demo.seomeow.com${slashes}`, "a")).toBe("https://demo.seomeow.com/post/a")
    expect(tagUrl(`https://demo.seomeow.com${slashes}`, "a")).toBe("https://demo.seomeow.com/tags/a")
    // Many slashes that are not at the end: the old /\/+$/ backtracked over each run.
    expect(timed(() => postUrl(`https://demo.seomeow.com${slashes}x`, "a"))).toBeLessThan(200)
    expect(timed(() => resolveUrl(`https://demo.seomeow.com${slashes}x`, "/a"))).toBeLessThan(200)
  })

  it("cuts a username at the first /, ? or # and refuses absurdly long input fast", () => {
    expect(channelSubdomain("t.me/Some_Channel/12?single#x")).toBe("some-channel")
    expect(channelSubdomain("Some_Channel#comments")).toBe("some-channel")
    expect(() => channelSubdomain(`a${"#".repeat(100_000)}\n`)).toThrow(SeoMeowError)
    expect(timed(() => channelSubdomain(`a${"#".repeat(100_000)}\n`))).toBeLessThan(200)
    expect(timed(() => channelBaseUrl(`@${"#".repeat(100_000)}\n`))).toBeLessThan(200)
  })
})
