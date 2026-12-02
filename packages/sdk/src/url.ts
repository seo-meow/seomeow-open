import { SeoMeowError } from "./errors.js"

export const SEOMEOW_DOMAIN = "seomeow.com"

/** Telegram usernames are 5-32 characters; anything much longer is not a channel. */
const MAX_CHANNEL_INPUT = 256

/** `base` without trailing slashes. A loop, not `/\/+$/`: that regex is quadratic on many slashes. */
function trimTrailingSlashes(base: string): string {
  let end = base.length
  while (end > 0 && base.charCodeAt(end - 1) === 47 /* "/" */) end--
  return base.slice(0, end)
}

/** `s` up to its first `/`, `?` or `#`. */
function beforePathOrQuery(s: string): string {
  const i = s.search(/[/?#]/)
  return i === -1 ? s : s.slice(0, i)
}

/**
 * Subdomain of a channel's blog: the Telegram username, lowercased, `_` → `-`.
 * `Alexandr_Palchikov` → `alexandr-palchikov`.
 */
export function channelSubdomain(username: string): string {
  const input = username.trim()
  if (input.length > MAX_CHANNEL_INPUT) throw new SeoMeowError(`Not a valid channel username: "${input.slice(0, 40)}..." (too long)`)
  const name = beforePathOrQuery(input.replace(/^@/, "").replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i, ""))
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
  return new URL(path, `${trimTrailingSlashes(baseUrl)}/`).toString()
}

/** Canonical post page: `<base>/post/<slug>`. */
export function postUrl(baseUrl: string, slug: string): string {
  return `${trimTrailingSlashes(baseUrl)}/post/${encodeURIComponent(slug)}`
}

/** Tag page: `<base>/tags/<slug>`. */
export function tagUrl(baseUrl: string, slug: string): string {
  return `${trimTrailingSlashes(baseUrl)}/tags/${encodeURIComponent(slug)}`
}
