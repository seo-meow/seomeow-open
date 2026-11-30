import { channelBaseUrl } from "@seomeow/sdk"

export const EMBED_VERSION = "0.1.0"
export const EMBED_CDN = `https://cdn.jsdelivr.net/npm/@seomeow/embed@${EMBED_VERSION}/dist/seomeow-embed.js`

export type SnippetVariant = "script" | "component" | "iframe" | "nextjs"

export interface SnippetOptions {
  channel: string
  variant: SnippetVariant
  limit?: number
  theme?: "light" | "dark" | "auto"
  lang?: "ru" | "en"
  /** Where iframe.html is hosted (no official host yet). */
  iframeHost?: string
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
/** For URLs: query separators stay readable; quotes and angle brackets are already percent-encoded by URLSearchParams. */
const escapeUrlAttr = (value: string) => value.replace(/"/g, "%22").replace(/</g, "%3C")

export function embedSnippet(options: SnippetOptions): string {
  // Throws SeoMeowError on an invalid channel, which the tool reports as text.
  channelBaseUrl(options.channel)
  const channel = escapeAttr(options.channel.trim())
  const limit = options.limit ?? 5
  const theme = options.theme ?? "auto"
  const lang = options.lang ?? "ru"

  switch (options.variant) {
    case "script":
      return [
        `<script`,
        `  src="${EMBED_CDN}"`,
        `  data-channel="${channel}"`,
        `  data-limit="${limit}"`,
        `  data-theme="${theme}"`,
        `  data-lang="${lang}"`,
        `  async></script>`,
      ].join("\n")
    case "component":
      return [
        `<script src="${EMBED_CDN}" async></script>`,
        ``,
        `<seomeow-feed channel="${channel}" limit="${limit}" theme="${theme}" lang="${lang}"></seomeow-feed>`,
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
