/**
 * The installation: on/off and the settings, like the backend's `extension_installation` row.
 * Off by default. The settings are the manifest's own (registry/extensions/audio2text/extension.yaml)
 * and are checked against its JSON Schema with the registry's validator, so the service and the
 * catalog cannot drift apart. Turning it off keeps the settings, the saved blog, the archive
 * boundary and the transcripts; only `reset` deletes the state.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import type { ExtensionManifest } from "@seomeow/sdk"

import type { MediaKind } from "./media.js"

export interface Audio2TextSettings {
  media_kinds: MediaKind[]
  max_duration_minutes: number
  display: "collapsed" | "expanded"
  transcribe_archive: boolean
}

export interface StoredState {
  enabled: boolean
  settings: Record<string, unknown>
  /**
   * When the extension was first turned on: posts created before it are the archive. Kept across
   * disable and enable (posts published while it was off count as new); only `reset` clears it.
   */
  enabled_at?: string
  /** The blog origin saved by `enable`, `scan` or `transcribe` with --blog; later commands use it. */
  blog?: string
}

export class SettingsError extends Error {}

const REGISTRY = join(import.meta.dirname, "..", "..", "..", "registry", "extensions")
let manifestCache: ExtensionManifest | undefined

export function manifest(): ExtensionManifest {
  manifestCache ??= loadRegistry(REGISTRY).extensions.find((e) => e.id === "audio2text")!
  return manifestCache
}

type Props = Record<string, { type?: string; default?: unknown }>
const props = (): Props => manifest().settings!.properties as Props

export function defaults(): Audio2TextSettings {
  const out: Record<string, unknown> = {}
  for (const [k, p] of Object.entries(props())) if (p.default !== undefined) out[k] = structuredClone(p.default)
  return out as unknown as Audio2TextSettings
}

export function checkSettings(input: Record<string, unknown>): Audio2TextSettings {
  const r = validateSettings(manifest().settings, input)
  if (!r.valid) throw new SettingsError(r.errors.join("; "))
  return { ...defaults(), ...(r.settings as Partial<Audio2TextSettings>) }
}

/** A CLI value ("voice,video", "true", "15") turned into the type the schema expects. */
export function parseValue(key: string, raw: string): unknown {
  const p = props()[key]
  if (!p) throw new SettingsError(`unknown setting "${key}"; settings: ${Object.keys(props()).join(", ")}`)
  if (p.type === "array") return raw.split(",").map((s) => s.trim()).filter(Boolean)
  if (p.type === "boolean") {
    if (raw === "true" || raw === "false") return raw === "true"
    throw new SettingsError(`${key}: true or false`)
  }
  if (p.type === "integer") {
    const n = Number(raw)
    if (!Number.isInteger(n)) throw new SettingsError(`${key}: a whole number`)
    return n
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
        return {
          enabled: data.enabled === true,
          settings: data.settings && typeof data.settings === "object" ? data.settings : {},
          ...(typeof data.enabled_at === "string" ? { enabled_at: data.enabled_at } : {}),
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

  get enabledAt(): string | undefined {
    return this.store.read().enabled_at
  }

  /** The saved blog origin, or undefined when none is saved yet. */
  get blog(): string | undefined {
    return this.store.read().blog
  }

  setBlog(origin: string): void {
    const s = this.store.read()
    if (s.blog !== origin) this.store.write({ ...s, blog: origin })
  }

  raw(): Record<string, unknown> {
    return this.store.read().settings
  }

  settings(): Audio2TextSettings {
    return checkSettings(this.raw())
  }

  /** On. The archive boundary is set on the first switch-on only and survives disable/enable. */
  enable(): void {
    const s = this.store.read()
    if (!s.enabled) this.store.write({ ...s, enabled: true, enabled_at: s.enabled_at ?? this.now().toISOString() })
  }

  disable(): void {
    const s = this.store.read()
    this.store.write({ ...s, enabled: false })
  }

  set(key: string, raw: string): unknown {
    const value = parseValue(key, raw)
    const s = this.store.read()
    const next = { ...s.settings, [key]: value }
    checkSettings(next)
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
