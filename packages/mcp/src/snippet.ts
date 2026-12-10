import { channelBaseUrl } from "@seomeow/sdk"

export const EMBED_VERSION = "0.1.0"
export const EMBED_CDN = `https://cdn.jsdelivr.net/npm/@seomeow/embed@${EMBED_VERSION}/dist/seomeow-embed.js`

/**
 * `integrity` of the CDN file per published version (Subresource Integrity). The release job prints
 * the value (scripts/release/embed-integrity.mjs); add it here after checking the published file
 * (RELEASE.md). A version without an entry gets no `integrity`: a wrong hash would block the script.
 */
export const EMBED_INTEGRITY: Readonly<Record<string, string>> = {}

/** A post for the <noscript> fallback: crawlers without JavaScript still see links to canonical pages. */
export interface FallbackPost {
  title: string
  url: string
}

export type SnippetVariant = "script" | "component" | "iframe" | "nextjs"

export interface SnippetOptions {
  channel: string
  variant: SnippetVariant
  limit?: number
  theme?: "light" | "dark" | "auto"
  lang?: "ru" | "en"
  /** Where iframe.html is hosted (no official host yet). */
  iframeHost?: string
  /**
   * The <noscript> fallback of the script and component variants: a link to the blog, plus these
   * posts when given. `false` leaves it out. Readers with JavaScript never see it.
   */
  fallback?: { posts?: FallbackPost[] } | false
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
/** For URLs: query separators stay readable; quotes and angle brackets are already percent-encoded by URLSearchParams. */
const escapeUrlAttr = (value: string) => value.replace(/"/g, "%22").replace(/</g, "%3C")

const escapeText = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** `<noscript>` with plain links: the blog, and the given posts (http(s) URLs only). */
export function noscriptFallback(blogUrl: string, lang: "ru" | "en", posts: FallbackPost[] = []): string {
  const items = posts
    .filter((post) => /^https?:\/\//i.test(post.url) && post.title.trim())
    .map((post) => `    <li><a href="${escapeAttr(post.url)}">${escapeText(post.title.trim())}</a></li>`)
  const all = lang === "en" ? "All channel posts" : "Все посты канала"
  return [
    `<noscript>`,
    ...(items.length ? [`  <ul>`, ...items, `  </ul>`] : []),
    `  <a href="${escapeAttr(blogUrl)}">${all}</a>`,
    `</noscript>`,
  ].join("\n")
}

export function embedSnippet(options: SnippetOptions): string {
  // Throws SeoMeowError on an invalid channel, which the tool reports as text.
  const blogUrl = channelBaseUrl(options.channel)
  const channel = escapeAttr(options.channel.trim())
  const limit = options.limit ?? 5
  const theme = options.theme ?? "auto"
  const lang = options.lang ?? "ru"
  const integrity = EMBED_INTEGRITY[EMBED_VERSION]
  const sri = integrity ? [`  integrity="${integrity}"`, `  crossorigin="anonymous"`] : []
  const fallback = options.fallback === false ? [] : [noscriptFallback(blogUrl, lang, options.fallback?.posts)]

  switch (options.variant) {
    case "script":
      return [
        `<script`,
        `  src="${EMBED_CDN}"`,
        ...sri,
        `  data-channel="${channel}"`,
        `  data-limit="${limit}"`,
        `  data-theme="${theme}"`,
        `  data-lang="${lang}"`,
        `  async></script>`,
        ...fallback,
      ].join("\n")
    case "component":
      return [
        `<script src="${EMBED_CDN}"${integrity ? ` integrity="${integrity}" crossorigin="anonymous"` : ""} async></script>`,
        ``,
        `<seomeow-feed channel="${channel}" limit="${limit}" theme="${theme}" lang="${lang}"></seomeow-feed>`,
        ...fallback,
      ].join("\n")
    case "iframe": {
      const host = (options.iframeHost ?? "https://YOUR-HOST").replace(/\/+$/, "")
      const query = new URLSearchParams({ channel: options.channel.trim(), limit: String(limit), theme, lang })
      return [
        `<iframe`,
        `  src="${escapeUrlAttr(`${host}/iframe.html?${query}`)}"`,
        `  title="${lang === "en" ? "Channel posts" : "Посты канала"}"`,
        `  loading="lazy"`,
        `  style="width:100%;height:640px;border:0"></iframe>`,
      ].join("\n")
    }
    case "nextjs":
      return [
        `// npm install @seomeow/embed`,
        `"use client"`,
        ``,
        `import { useEffect } from "react"`,
        ``,
        `export function ChannelFeed() {`,
        `  useEffect(() => {`,
        `    void import("@seomeow/embed") // registers <seomeow-feed> in the browser`,
        `  }, [])`,
        `  // @ts-expect-error custom element; see docs/embed.md for a typed declaration`,
        `  return <seomeow-feed channel="${channel}" limit={${limit}} theme="${theme}" lang="${lang}" />`,
        `}`,
      ].join("\n")
  }
}
