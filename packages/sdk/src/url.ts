import { SeoMeowError } from "./errors.js"

export const SEOMEOW_DOMAIN = "seomeow.com"

/**
 * Subdomain of a channel's blog: the Telegram username, lowercased, `_` → `-`.
 * `Alexandr_Palchikov` → `alexandr-palchikov`.
 */
export function channelSubdomain(username: string): string {
  const name = username
    .trim()
    .replace(/^@/, "")
    .replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i, "")
    .replace(/[/?#].*$/, "")
    .toLowerCase()
    .replace(/_/g, "-")
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name)) {
    throw new SeoMeowError(`Not a valid channel username: "${username}"`)
  }
  return name
}

/**
 * Blog base URL for a channel. Accepts a username (`Alexandr_Palchikov`, `@Alexandr_Palchikov`),
 * a Telegram link (`https://t.me/Alexandr_Palchikov`), a blog host (`alexandr-palchikov.seomeow.com`)
 * or any blog URL (custom domains included). Returns the origin without a trailing slash.
 */
export function channelBaseUrl(channel: string): string {
  const input = channel.trim()
  if (/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i.test(input) || input.startsWith("@")) {
    return `https://${channelSubdomain(input)}.${SEOMEOW_DOMAIN}`
  }
  if (/^https?:\/\//i.test(input)) {
    try {
      return new URL(input).origin
    } catch {
      throw new SeoMeowError(`Not a valid URL: "${channel}"`)
    }
  }
  if (input.includes(".")) {
    return channelBaseUrl(`https://${input}`)
  }
  return `https://${channelSubdomain(input)}.${SEOMEOW_DOMAIN}`
}

/** Absolute URL for a path the API returns relative to the blog (`/cdn/c.jpg`). */
export function resolveUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  return new URL(path, `${baseUrl.replace(/\/+$/, "")}/`).toString()
}

/** Canonical post page: `<base>/post/<slug>`. */
export function postUrl(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/post/${encodeURIComponent(slug)}`
}

/** Tag page: `<base>/tags/<slug>`. */
export function tagUrl(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/tags/${encodeURIComponent(slug)}`
}
