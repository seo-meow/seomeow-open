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
