/**
 * Types of an extension manifest (`registry/extensions/<id>/extension.yaml`).
 * Source of truth: `registry/schema/extension.schema.json`; a registry test keeps both in sync.
 */

export const EXTENSION_KINDS = ["builtin", "service", "widget"] as const
export const EXTENSION_CATEGORIES = ["seo", "geo", "crossposting", "analytics", "content", "embed"] as const
export const EXTENSION_SOURCES = ["telegram", "max"] as const
export const EXTENSION_SCOPES = ["posts:read", "channel:read", "stats:read", "posts:write", "webhooks"] as const
export const EXTENSION_EVENTS = ["post.changed", "channel.updated", "member.joined"] as const
export const EXTENSION_STATUSES = ["stable", "beta", "planned"] as const
export const EXTENSION_PRICING = ["free", "included-basic", "included-pro", "paid"] as const

export type ExtensionKind = (typeof EXTENSION_KINDS)[number]
export type ExtensionCategory = (typeof EXTENSION_CATEGORIES)[number]
export type ExtensionSource = (typeof EXTENSION_SOURCES)[number]
export type ExtensionScope = (typeof EXTENSION_SCOPES)[number]
export type ExtensionEvent = (typeof EXTENSION_EVENTS)[number]
export type ExtensionStatus = (typeof EXTENSION_STATUSES)[number]
export type ExtensionPricing = (typeof EXTENSION_PRICING)[number]

export interface LocalizedText {
  ru: string
  en: string
}

export interface ExtensionAuthor {
  name: string
  /** GitHub login (person or organization), without @; the avatar is https://github.com/<login>.png. */
  github?: string
  url?: string
  email?: string
}

export interface ExtensionEndpoints {
  /** HTTPS URL that receives signed webhook events (wave 2). */
  webhook_url?: string
  /** HTTPS URL of the extension's own setup page. */
  setup_url?: string
}

/** JSON Schema of the settings form shown to the channel owner. */
export interface ExtensionSettingsSchema {
  type: "object"
  properties?: Record<string, unknown>
  required?: string[]
  [key: string]: unknown
}

/** One version in an extension's update history. */
export interface ChangelogEntry {
  version: string
  /** YYYY-MM-DD. */
  date: string
  /** GitHub logins of the people who made this version. */
  by: string[]
  /** The pull request of this version. */
  pr?: string
  changes: { ru: string[]; en: string[] }
}

/** A live example of what the extension makes: the "See an example" button on its page. */
export interface ExtensionExample {
  title: LocalizedText
  /** https address, or a marketplace demo path relative to the site (`demo/<id>/...`). */
  url: string
  note?: LocalizedText
}

export interface ExtensionManifest {
  $schema?: string
  id: string
  name: string
  /** https URL or a repository path under `site/assets/icons/` (24px line icon). */
  icon?: string
  /** Preview images (16:9): https URLs or repository paths under `site/assets/media/`. */
  media?: string[]
  /** Live examples: https addresses or marketplace demo paths (`demo/<id>/...`). */
  examples?: ExtensionExample[]
  description: LocalizedText
  author: ExtensionAuthor
  /** GitHub logins of the people who worked on the code, most commits first. */
  contributors?: string[]
  /** Current version (semver); equals the first changelog entry when there is one. */
  version?: string
  /** Update history, newest first. */
  changelog?: ChangelogEntry[]
  /** id of the catalog extension this one started from (`create-seomeow-extension --from <id>`). */
  forked_from?: string
  kind: ExtensionKind
  categories: ExtensionCategory[]
  sources?: ExtensionSource[]
  scopes?: ExtensionScope[]
  events?: ExtensionEvent[]
  settings?: ExtensionSettingsSchema
  endpoints?: ExtensionEndpoints
  homepage?: string
  repo?: string
  /** SPDX license id. Required for `service` and `widget`. */
  license?: string
  status: ExtensionStatus
  /** Place in the marketplace list, smaller is higher (1-999). Live (stable) ones come first regardless. */
  rank?: number
  pricing?: ExtensionPricing
}

/** Top-level manifest fields, in schema order. */
export const MANIFEST_FIELDS = [
  "$schema",
  "id",
  "name",
  "icon",
  "media",
  "examples",
  "description",
  "author",
  "contributors",
  "version",
  "changelog",
  "forked_from",
  "kind",
  "categories",
  "sources",
  "scopes",
  "events",
  "settings",
  "endpoints",
  "homepage",
  "repo",
  "license",
  "status",
  "rank",
  "pricing",
] as const satisfies readonly (keyof ExtensionManifest)[]

/** Shape of `registry/index.json`. */
export interface RegistryIndex {
  schema_version: 1
  count: number
  extensions: ExtensionManifest[]
}
