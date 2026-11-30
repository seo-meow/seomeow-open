import { describe, expect, it } from "vitest"
import { embedSnippet, noscriptFallback } from "../src/snippet.js"

describe("embed snippet fallback for crawlers", () => {
  it("lists the given posts as plain links to their canonical pages, then the blog", () => {
    const html = noscriptFallback("https://alpha.seomeow.com", "ru", [
      { title: "Первый <пост> & ко", url: "https://alpha.seomeow.com/post/1-first" },
      { title: "  ", url: "https://alpha.seomeow.com/post/2" },
      { title: "Bad", url: "javascript:alert(1)" },
    ])
    expect(html).toBe(
      [
        "<noscript>",
        "  <ul>",
        '    <li><a href="https://alpha.seomeow.com/post/1-first">Первый &lt;пост&gt; &amp; ко</a></li>',
        "  </ul>",
        '  <a href="https://alpha.seomeow.com">Все посты канала</a>',
        "</noscript>",
      ].join("\n")
    )
  })

  it("is on by default for script and component, off with fallback: false, never on iframe", () => {
    expect(embedSnippet({ channel: "alpha.seomeow.com", variant: "script" })).toContain("<noscript>")
    expect(embedSnippet({ channel: "alpha.seomeow.com", variant: "component" })).toContain("<noscript>")
    expect(embedSnippet({ channel: "alpha.seomeow.com", variant: "script", fallback: false })).not.toContain("<noscript>")
    expect(embedSnippet({ channel: "alpha.seomeow.com", variant: "iframe" })).not.toContain("<noscript>")
  })
})
