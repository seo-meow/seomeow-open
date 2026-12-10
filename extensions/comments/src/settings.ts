/**
 * Settings of the comments extension: defaults and validation. The names, values and defaults
 * are the manifest's (registry/extensions/comments/extension.yaml); a test keeps them in sync.
 */
import type { CommentsSettings } from "./types.js"

export const DEFAULT_SETTINGS: Readonly<CommentsSettings> = Object.freeze({
  view: "telegram_widget",
  show_names: "first_name",
  min_length: 10,
  hide_links: true,
  moderation: "auto_spam_filter",
  max_per_post: 50,
  show_avatars: true,
})

const ENUMS = {
  view: ["telegram_widget", "list"],
  show_names: ["full", "first_name", "anonymous"],
  moderation: ["auto_spam_filter", "manual"],
} as const

const RANGES = { min_length: [0, 500], max_per_post: [1, 500] } as const

export class SettingsError extends Error {}

/** Checks one value; returns it typed or throws `SettingsError` with a readable message. */
export function parseSetting<K extends keyof CommentsSettings>(key: K, value: unknown): CommentsSettings[K] {
  if (key in ENUMS) {
    const allowed = ENUMS[key as keyof typeof ENUMS] as readonly string[]
    if (typeof value !== "string" || !allowed.includes(value)) {
      throw new SettingsError(`${key}: expected one of ${allowed.join(", ")}`)
    }
    return value as CommentsSettings[K]
  }
  if (key in RANGES) {
    const [min, max] = RANGES[key as keyof typeof RANGES]
    const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value
    if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
      throw new SettingsError(`${key}: expected an integer from ${min} to ${max}`)
    }
    return n as CommentsSettings[K]
  }
  if (key === "hide_links" || key === "show_avatars") {
    if (value === true || value === "true") return true as CommentsSettings[K]
    if (value === false || value === "false") return false as CommentsSettings[K]
    throw new SettingsError(`${key}: expected true or false`)
  }
  throw new SettingsError(`unknown setting: ${String(key)}`)
}

export function isSettingKey(key: string): key is keyof CommentsSettings {
  return Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)
}

/** Stored settings over the defaults. Unknown keys and invalid values fall back to the default. */
export function resolveSettings(stored: Readonly<Record<string, unknown>> | undefined): CommentsSettings {
  const out: CommentsSettings = { ...DEFAULT_SETTINGS }
  for (const [key, value] of Object.entries(stored ?? {})) {
    if (!isSettingKey(key)) continue
    try {
      ;(out as unknown as Record<string, unknown>)[key] = parseSetting(key, value)
    } catch {
      // keep the default
    }
  }
  return out
}
