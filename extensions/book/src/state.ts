/**
 * The installation: on/off and the settings, like the backend's `extension_installation` row.
 * Off by default. The settings are the manifest's own (registry/extensions/book/extension.yaml) and
 * are checked against its JSON Schema with the registry's validator, so the service and the catalog
 * cannot drift apart. Turning it off keeps the settings and the books already built; only `reset`
 * deletes the state.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import type { ExtensionManifest } from "@seomeow/sdk"

export type Structure = "thematic" | "chronological" | "story"
export type Editing = "as_is" | "light" | "deep" | "typos"
export type Format = "pdf" | "epub" | "print_pdf"

export interface BookScope {
  from?: string
  to?: string
  tags?: string[]
}

export interface BookSettings {
  scope: BookScope
  structure: Structure
  editing: Editing
  formats: Format[]
  cover: "auto" | "upload"
  language: string
}

export interface StoredState {
  enabled: boolean
  settings: Record<string, unknown>
  enabled_at?: string
}

export class SettingsError extends Error {}

const REGISTRY = join(import.meta.dirname, "..", "..", "..", "registry", "extensions")
let manifestCache: ExtensionManifest | undefined

export function manifest(): ExtensionManifest {
  manifestCache ??= loadRegistry(REGISTRY).extensions.find((e) => e.id === "book")!
  return manifestCache
}

type Prop = { type?: string; default?: unknown; properties?: Record<string, Prop> }
const props = (): Record<string, Prop> => manifest().settings!.properties as Record<string, Prop>

/** Every key `set` accepts: top-level settings and the fields of `scope` as `scope.from`. */
export function settingKeys(): string[] {
  const out: string[] = []
  for (const [k, p] of Object.entries(props())) {
    if (p.type === "object" && p.properties) for (const sub of Object.keys(p.properties)) out.push(`${k}.${sub}`)
    else out.push(k)
  }
  return out
}

export function defaults(): BookSettings {
  const out: Record<string, unknown> = { scope: {} }
  for (const [k, p] of Object.entries(props())) if (p.default !== undefined) out[k] = structuredClone(p.default)
  return out as unknown as BookSettings
}

/** Validates a full settings object with the manifest's schema and fills the defaults. */
export function checkSettings(input: Record<string, unknown>): BookSettings {
  const r = validateSettings(manifest().settings, input)
  if (!r.valid) throw new SettingsError(r.errors.join("; "))
  const s = { ...defaults(), ...(r.settings as Partial<BookSettings>) } as BookSettings
  const { from, to } = s.scope ?? {}
  if (from && to && from > to) throw new SettingsError(`scope.from (${from}) is after scope.to (${to})`)
  return { ...s, scope: s.scope ?? {} }
}

function propFor(key: string): Prop | undefined {
  const [top, sub] = key.split(".", 2)
  const p = props()[top!]
  if (!p) return undefined
  if (sub === undefined) return p.type === "object" ? undefined : p
  return p.properties?.[sub]
}

/** A CLI value ("epub,pdf", "2026-01-01", "light") turned into the type the schema expects. */
export function parseValue(key: string, raw: string): unknown {
  const p = propFor(key)
  if (!p) throw new SettingsError(`unknown setting "${key}"; settings: ${settingKeys().join(", ")}`)
  if (p.type === "array") return raw.split(",").map((s) => s.trim()).filter(Boolean)
  if (p.type === "boolean") {
    if (raw === "true" || raw === "false") return raw === "true"
    throw new SettingsError(`${key}: true or false`)
  }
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
        return { enabled: data.enabled === true, settings: data.settings && typeof data.settings === "object" ? data.settings : {}, ...(data.enabled_at ? { enabled_at: data.enabled_at } : {}) }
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

  raw(): Record<string, unknown> {
    return this.store.read().settings
  }

  settings(): BookSettings {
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
    const next = structuredClone(s.settings)
    const [top, sub] = key.split(".", 2)
    if (sub !== undefined) next[top!] = { ...((next[top!] as Record<string, unknown>) ?? {}), [sub]: value }
    else next[top!] = value
    checkSettings(next)
    this.store.write({ ...s, settings: next })
    return value
  }

  unset(key: string): void {
    if (!propFor(key)) throw new SettingsError(`unknown setting "${key}"`)
    const s = this.store.read()
    const next = structuredClone(s.settings)
    const [top, sub] = key.split(".", 2)
    if (sub !== undefined) {
      const obj = { ...((next[top!] as Record<string, unknown>) ?? {}) }
      delete obj[sub]
      next[top!] = obj
    } else delete next[top!]
    this.store.write({ ...s, settings: next })
  }

  reset(): void {
    this.store.remove()
  }
}
