/**
 * Settings of the site-sync extension: defaults and validation. Names, values and defaults are the
 * manifest's (registry/extensions/site-sync/extension.yaml); a test keeps them in sync.
 *
 * Addresses must be https. Plain http is accepted only for 127.0.0.1 / localhost, and only when the
 * service runs with SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 (local receivers, tests, the demo).
 */
import type { SiteSyncSettings } from "./types.js"

export const DEFAULT_SETTINGS: Readonly<SiteSyncSettings> = Object.freeze({
  delivery: "webhook",
  publish_mode: "publish",
  seomeow_indexing: "keep",
})

const ENUMS = {
  delivery: ["webhook", "wordpress", "api_pull", "rss_pull"],
  publish_mode: ["publish", "draft"],
  seomeow_indexing: ["keep", "canonical_to_site", "redirect_to_site"],
  ownership_verification: ["dns_txt", "meta_tag"],
} as const

const URL_KEYS = ["site_url", "webhook_url"] as const
const KEYS = ["site_url", "webhook_url", "post_url_pattern", "delivery", "publish_mode", "seomeow_indexing", "ownership_verification"] as const

export class SettingsError extends Error {}

export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase()
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h)
}

/** https, or http on a loopback host when `allowLocal`. No credentials in the URL. */
export function checkUrl(key: string, value: unknown, allowLocal = false): string {
  if (typeof value !== "string" || value.trim() === "") throw new SettingsError(`${key}: expected a URL`)
  let u: URL
  try {
    u = new URL(value.trim())
  } catch {
    throw new SettingsError(`${key}: not a valid URL`)
  }
  if (u.username || u.password) throw new SettingsError(`${key}: no user or password in the URL`)
  const local = isLoopbackHost(u.hostname)
  if (u.protocol === "https:") return u.toString()
  if (u.protocol === "http:" && local && allowLocal) return u.toString()
  if (u.protocol === "http:" && local) throw new SettingsError(`${key}: http is allowed only for a local receiver with SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1`)
  throw new SettingsError(`${key}: https only`)
}

export function isSettingKey(key: string): key is keyof SiteSyncSettings {
  return (KEYS as readonly string[]).includes(key)
}

export function parseSetting<K extends keyof SiteSyncSettings>(key: K, value: unknown, allowLocal = false): SiteSyncSettings[K] {
  if (key in ENUMS) {
    const allowed = ENUMS[key as keyof typeof ENUMS] as readonly string[]
    if (typeof value !== "string" || !allowed.includes(value)) throw new SettingsError(`${key}: expected one of ${allowed.join(", ")}`)
    return value as SiteSyncSettings[K]
  }
  if ((URL_KEYS as readonly string[]).includes(key)) return checkUrl(key, value, allowLocal) as SiteSyncSettings[K]
  if (key === "post_url_pattern") {
    if (typeof value !== "string" || !value.includes("{slug}")) throw new SettingsError("post_url_pattern: must contain {slug}")
    checkUrl(key, value.replace("{slug}", "slug"), allowLocal)
    return value.trim() as SiteSyncSettings[K]
  }
  throw new SettingsError(`unknown setting: ${String(key)}`)
}

/**
 * Stored values that `resolveSettings` drops, with the reason: e.g. an http://127.0.0.1 webhook_url
 * saved with SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1 and read by a run without it.
 */
export function ignoredSettings(stored: Readonly<Record<string, unknown>> | undefined, allowLocal = false): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(stored ?? {})) {
    if (!isSettingKey(key)) continue
    try {
      parseSetting(key, value, allowLocal)
    } catch (e) {
      out[key] = `${JSON.stringify(value)} is stored but ignored: ${(e as Error).message.replace(`${key}: `, "")}`
    }
  }
  return out
}

/** Stored settings over the defaults. Unknown keys and invalid values fall back to the default. */
export function resolveSettings(stored: Readonly<Record<string, unknown>> | undefined, allowLocal = false): SiteSyncSettings {
  const out: SiteSyncSettings = { ...DEFAULT_SETTINGS }
  for (const [key, value] of Object.entries(stored ?? {})) {
    if (!isSettingKey(key)) continue
    try {
      ;(out as unknown as Record<string, unknown>)[key] = parseSetting(key, value, allowLocal)
    } catch {
      // keep the default
    }
  }
  return out
}

/** The post page on the owner's site from `post_url_pattern`, or null. */
export function sitePostUrl(settings: SiteSyncSettings, slug: string): string | null {
  return settings.post_url_pattern ? settings.post_url_pattern.replace("{slug}", encodeURIComponent(slug)) : null
}
