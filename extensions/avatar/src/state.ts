/**
 * The installation: on/off and the settings, like the backend's `extension_installation` row.
 * Off by default. The settings are the manifest's own (registry/extensions/avatar/extension.yaml)
 * and are checked against its JSON Schema with the registry's validator, so the service and the
 * catalog cannot drift apart. Turning it off keeps the settings and the saved posts; only `reset`
 * deletes the state (and `forget` the saved posts).
 *
 * Two values the schema allows are not built in this version and are refused by the service with a
 * plain reason: `visibility: public_on_blog` (readers' mode, a team decision) and
 * `sources: comments` (after the comments extension and a decision on commenters' data).
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import type { ExtensionManifest } from "@seomeow/sdk"

import type { Persona } from "./answer.js"
import type { ReportKind } from "./report.js"

export interface AvatarSettings {
  visibility: "private" | "public_on_blog"
  sources: ("posts" | "comments")[]
  analysis_reports: ReportKind[]
  persona_strictness: Persona
}

export interface StoredState {
  enabled: boolean
  settings: Record<string, unknown>
  enabled_at?: string
  /** The blog `index` saved last; every other command uses it, so the posts never come from another channel. */
  blog?: string
}

export class SettingsError extends Error {}

const REGISTRY = join(import.meta.dirname, "..", "..", "..", "registry", "extensions")
let manifestCache: ExtensionManifest | undefined

export function manifest(): ExtensionManifest {
  manifestCache ??= loadRegistry(REGISTRY).extensions.find((e) => e.id === "avatar")!
  return manifestCache
}

type Prop = { type?: string; default?: unknown }
const props = (): Record<string, Prop> => manifest().settings!.properties as Record<string, Prop>

export function settingKeys(): string[] {
  return Object.keys(props())
}

export function defaults(): AvatarSettings {
  const out: Record<string, unknown> = {}
  for (const [k, p] of Object.entries(props())) if (p.default !== undefined) out[k] = structuredClone(p.default)
  return out as unknown as AvatarSettings
}

export function checkSettings(input: Record<string, unknown>): AvatarSettings {
  const r = validateSettings(manifest().settings, input)
  if (!r.valid) throw new SettingsError(r.errors.join("; "))
  return { ...defaults(), ...(r.settings as Partial<AvatarSettings>) }
}

export function parseValue(key: string, raw: string): unknown {
  const p = props()[key]
  if (!p) throw new SettingsError(`unknown setting "${key}"; settings: ${settingKeys().join(", ")}`)
  if (p.type === "array") return raw.split(",").map((s) => s.trim()).filter(Boolean)
  return raw.trim()
}

export interface StateStore {
  read(): StoredState
  write(state: StoredState): void
  remove(): void
}

const empty = (): StoredState => ({ enabled: false, settings: {} })

export function memoryStore(initial: StoredState = empty()): StateStore {
  let state = structuredClone(initial)
  return { read: () => structuredClone(state), write: (s) => void (state = structuredClone(s)), remove: () => void (state = empty()) }
}

export function fileStore(path: string): StateStore {
  return {
    read() {
      try {
        const data = JSON.parse(readFileSync(path, "utf8")) as Partial<StoredState>
        return {
          enabled: data.enabled === true,
          settings: data.settings && typeof data.settings === "object" ? data.settings : {},
          ...(data.enabled_at ? { enabled_at: data.enabled_at } : {}),
          ...(typeof data.blog === "string" && data.blog ? { blog: data.blog } : {}),
        }
      } catch {
        return empty()
      }
    },
    write(state) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(`${path}.tmp`, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
      renameSync(`${path}.tmp`, path)
      chmodSync(path, 0o600)
    },
    remove: () => rmSync(path, { force: true }),
  }
}

export class Installation {
  constructor(
    private readonly store: StateStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get enabled(): boolean {
    return this.store.read().enabled
  }

  /** The blog saved by `index`, or undefined when none was set up yet. */
  get blog(): string | undefined {
    return this.store.read().blog
  }

  setBlog(blog: string): void {
    const s = this.store.read()
    if (s.blog !== blog) this.store.write({ ...s, blog })
  }

  raw(): Record<string, unknown> {
    return this.store.read().settings
  }

  settings(): AvatarSettings {
    return checkSettings(this.raw())
  }

  enable(): void {
    const s = this.store.read()
    if (!s.enabled) this.store.write({ ...s, enabled: true, enabled_at: this.now().toISOString() })
  }

  disable(): void {
    const s = this.store.read()
    this.store.write({ ...s, enabled: false })
  }

  set(key: string, raw: string): unknown {
    const value = parseValue(key, raw)
    const s = this.store.read()
    const next = { ...structuredClone(s.settings), [key]: value }
    checkSettings(next)
    this.store.write({ ...s, settings: next })
    return value
  }

  unset(key: string): void {
    if (!props()[key]) throw new SettingsError(`unknown setting "${key}"`)
    const s = this.store.read()
    const next = structuredClone(s.settings)
    delete next[key]
    this.store.write({ ...s, settings: next })
  }

  reset(): void {
    this.store.remove()
  }
}
