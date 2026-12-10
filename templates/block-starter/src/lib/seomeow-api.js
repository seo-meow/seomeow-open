/**
 * Small read-only client for the public SeoMeow API (GET https://<channel>.seomeow.com/api/v1/...).
 * Vendored on purpose: the starter has no dependencies, so it opens in StackBlitz in seconds.
 * The full typed client is @seomeow/sdk.
 */
import { checkUrl, safeFetch } from "./safe-fetch.js"

export const DEMO_CHANNEL = "Alexandr_Palchikov"
export const SEOMEOW_DOMAIN = "seomeow.com"

export class ChannelError extends Error {
  constructor(message) {
    super(message)
    this.name = "ChannelError"
  }
}

/**
 * Channel username or blog address -> blog origin. Accepts `Alexandr_Palchikov`, `@name`,
 * `https://t.me/name`, `name.seomeow.com`, `https://name.seomeow.com/...`. A custom domain is
 * accepted only when it is in `allowHosts`; anything else throws, so a visitor can never point
 * the service at an arbitrary address.
 */
export function channelOrigin(input, allowHosts = []) {
  const value = String(input ?? "").trim()
  if (!value || value.length > 200) throw new ChannelError("channel is empty or too long")
  let name = value.replace(/^@/, "").replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i, "")
  if (/^https?:\/\//i.test(name) || name.includes(".")) {
    let host
    try {
      host = new URL(/^https?:\/\//i.test(name) ? name : `https://${name}`).hostname.toLowerCase()
    } catch {
      throw new ChannelError("not a valid blog address")
    }
    const match = host.match(/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.seomeow\.com$/)
    if (match) return `https://${match[1]}.${SEOMEOW_DOMAIN}`
    if (allowHosts.map((h) => h.toLowerCase()).includes(host)) return `https://${host}`
    throw new ChannelError("only *.seomeow.com blogs (or hosts in SEOMEOW_ALLOWED_HOSTS)")
  }
  name = name.replace(/[/?#].*$/, "").toLowerCase().replace(/_/g, "-")
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(name)) throw new ChannelError("not a valid channel username")
  return `https://${name}.${SEOMEOW_DOMAIN}`
}

/** Absolute URL for a path the API returns relative to the blog (`/cdn/c.jpg`). */
export function assetUrl(origin, path) {
  if (!path) return ""
  if (/^(?:https:|data:image\/)/i.test(path)) return path
  if (/^[a-z]+:/i.test(path)) return ""
  return new URL(path, `${origin}/`).toString()
}

export function postUrl(origin, slug) {
  return `${origin}/post/${encodeURIComponent(slug)}`
}

/**
 * Creates an API client for one channel.
 * @param {string} origin blog origin from channelOrigin()
 * @param {{ fetch?: typeof fetch, allowHosts?: string[], fixtures?: object, cache?: Map<string, any>, ttlMs?: number }} [options]
 */
export function createApi(origin, options = {}) {
  const cache = options.cache
  const ttlMs = options.ttlMs ?? 60_000
  const fixtures = options.fixtures

  async function get(path) {
    if (fixtures) {
      const value = fixtures.get(path)
      if (value === undefined) throw new ChannelError(`fixture missing for ${path}`)
      return structuredClone(value)
    }
    const url = `${origin}/api/v1${path}`
    const hit = cache?.get(url)
    if (hit && hit.expires > Date.now()) return structuredClone(hit.value)
    checkUrl(url, { allowHosts: options.allowHosts })
    const res = await safeFetch(url, { fetch: options.fetch, allowHosts: options.allowHosts })
    if (res.status === 404) return null
    if (res.status < 200 || res.status >= 300) throw new ChannelError(`SeoMeow API answered ${res.status} for ${path}`)
    let value
    try {
      value = JSON.parse(res.text)
    } catch {
      throw new ChannelError(`SeoMeow API returned non-JSON for ${path}`)
    }
    if (cache) {
      if (cache.size > 200) cache.delete(cache.keys().next().value)
      cache.set(url, { value, expires: Date.now() + ttlMs })
    }
    return structuredClone(value)
  }

  return {
    origin,
    channel: () => get("/channel"),
    posts: (size = 10) => get(`/posts?size=${Number(size) || 10}`),
    post: (slug) => get(`/posts/${encodeURIComponent(slug)}`),
    postsByTag: (tag, size = 6) => get(`/posts/by-tag/${encodeURIComponent(tag)}?size=${Number(size) || 6}`),
    tags: () => get("/tags"),
    asset: (path) => assetUrl(origin, path),
    postUrl: (slug) => postUrl(origin, slug),
  }
}
