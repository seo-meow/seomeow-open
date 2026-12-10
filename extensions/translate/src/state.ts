/**
 * The installation: on/off and the settings, like the backend's `extension_installation` row.
 * Off by default. The settings are the manifest's own (registry/extensions/translate/extension.yaml)
 * and are checked against its JSON Schema with the registry's validator, so the service and the
 * catalog cannot drift apart. Turning it off keeps the settings and the translations; only `reset`
 * deletes the state.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import type { ExtensionManifest } from "@seomeow/sdk"

import type { Mode } from "./prompt.js"

export interface TranslateSettings {
  languages: string[]
  source_language: string
  mode: Mode
  glossary: string[]
  auto_translate_new: boolean
  translate_history: boolean
}

export interface StoredState {
  enabled: boolean
  settings: Record<string, unknown>
  /** When the extension was last turned on: "new posts" are the ones created after it. */
  enabled_at?: string
}

export class SettingsError extends Error {}

const REGISTRY = join(import.meta.dirname, "..", "..", "..", "registry", "extensions")
let manifestCache: ExtensionManifest | undefined

export function manifest(): ExtensionManifest {
  manifestCache ??= loadRegistry(REGISTRY).extensions.find((e) => e.id === "translate")!
  return manifestCache
}

type Props = Record<string, { type?: string; default?: unknown; items?: { enum?: string[] } }>
const props = (): Props => manifest().settings!.properties as Props

export function defaults(): Omit<TranslateSettings, "languages"> & { languages: string[] } {
  const out: Record<string, unknown> = { languages: [], glossary: [] }
  for (const [k, p] of Object.entries(props())) if (p.default !== undefined) out[k] = p.default
  return out as unknown as TranslateSettings
}

/** Validates a full settings object with the manifest's schema (languages required). */
export function checkSettings(input: Record<string, unknown>): TranslateSettings {
  const r = validateSettings(manifest().settings, input)
  if (!r.valid) throw new SettingsError(r.errors.join("; "))
  return { ...defaults(), ...(r.settings as Partial<TranslateSettings>) } as TranslateSettings
}

/** A CLI value ("en,de", "true", "adapt") turned into the type the schema expects. */
export function parseValue(key: string, raw: string): unknown {
  const p = props()[key]
  if (!p) throw new SettingsError(`unknown setting "${key}"; settings: ${Object.keys(props()).join(", ")}`)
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

  get enabledAt(): string | undefined {
    return this.store.read().enabled_at
  }

  raw(): Record<string, unknown> {
    return this.store.read().settings
  }

  /** Settings with defaults; throws SettingsError while `languages` is not set. */
  settings(): TranslateSettings {
    const raw = this.raw()
    if (!Array.isArray(raw.languages) || raw.languages.length === 0) throw new SettingsError('no languages yet: npm run cli -- set languages en,de')
    return checkSettings(raw)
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
    const next = { ...s.settings, [key]: value }
    // Check the whole object; a placeholder language stands in until `languages` is set.
    checkSettings({ languages: ["en"], ...next })
    this.store.write({ ...s, settings: next })
    return value
  }

  unset(key: string): void {
    if (!props()[key]) throw new SettingsError(`unknown setting "${key}"`)
    const s = this.store.read()
    const { [key]: _, ...rest } = s.settings
    this.store.write({ ...s, settings: rest })
  }

  reset(): void {
    this.store.remove()
  }
}
