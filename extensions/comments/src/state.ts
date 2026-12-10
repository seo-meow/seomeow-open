/**
 * The installation state of the extension, like the backend's `extension_installation` row:
 * on/off, settings and the owner's decisions. Off by default. Turning it off keeps the settings
 * and decisions, so turning it on again restores everything; only `reset` deletes them.
 *
 * A JSON file is enough for one channel run by its author or a contributor. In SeoMeow the same
 * shape lives in the backend (PUT /api/v1/admin/extensions/comments) and moderation in its own
 * table (docs/extensions/comments.md, "Модель данных").
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import { isSettingKey, parseSetting, resolveSettings, SettingsError } from "./settings.js"
import type { CommentsSettings } from "./types.js"
import type { OwnerDecisions } from "./moderate.js"

export interface StoredState {
  enabled: boolean
  /** Only the values the owner changed; defaults come from settings.ts. */
  settings: Record<string, unknown>
  /** "<postId>:<commentId>" keys. */
  hidden: string[]
  approved: string[]
}

export const EMPTY_STATE: Readonly<StoredState> = Object.freeze({ enabled: false, settings: {}, hidden: [], approved: [] })

export interface StateStore {
  read(): StoredState
  write(state: StoredState): void
}

export function memoryStore(initial: StoredState = { ...EMPTY_STATE, settings: {}, hidden: [], approved: [] }): StateStore {
  let state = structuredClone(initial)
  return { read: () => structuredClone(state), write: (s) => void (state = structuredClone(s)) }
}

export function fileStore(path: string): StateStore {
  return {
    read() {
      let raw: string
      try {
        raw = readFileSync(path, "utf8")
      } catch {
        return { ...EMPTY_STATE, settings: {}, hidden: [], approved: [] }
      }
      const data = JSON.parse(raw) as Partial<StoredState>
      return {
        enabled: data.enabled === true,
        settings: data.settings && typeof data.settings === "object" ? data.settings : {},
        hidden: Array.isArray(data.hidden) ? data.hidden.filter((x): x is string => typeof x === "string") : [],
        approved: Array.isArray(data.approved) ? data.approved.filter((x): x is string => typeof x === "string") : [],
      }
    },
    write(state) {
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`)
      renameSync(tmp, path)
    },
  }
}

/** Operations an owner (or the CLI) performs. Each returns the new state. */
export class Installation {
  constructor(private readonly store: StateStore) {}

  state(): StoredState {
    return this.store.read()
  }

  isEnabled(): boolean {
    return this.store.read().enabled
  }

  settings(): CommentsSettings {
    return resolveSettings(this.store.read().settings)
  }

  enable(): StoredState {
    return this.update((s) => ({ ...s, enabled: true }))
  }

  /** Off: nothing is fetched or rendered; settings and decisions stay. */
  disable(): StoredState {
    return this.update((s) => ({ ...s, enabled: false }))
  }

  set(key: string, value: unknown): StoredState {
    if (!isSettingKey(key)) throw new SettingsError(`unknown setting: ${key}`)
    const parsed = parseSetting(key, value)
    return this.update((s) => ({ ...s, settings: { ...s.settings, [key]: parsed } }))
  }

  hide(postId: number, commentId: number): StoredState {
    const key = `${postId}:${commentId}`
    return this.update((s) => ({ ...s, hidden: [...new Set([...s.hidden, key])] }))
  }

  unhide(postId: number, commentId: number): StoredState {
    const key = `${postId}:${commentId}`
    return this.update((s) => ({ ...s, hidden: s.hidden.filter((k) => k !== key) }))
  }

  approve(postId: number, commentId: number): StoredState {
    const key = `${postId}:${commentId}`
    return this.update((s) => ({ ...s, approved: [...new Set([...s.approved, key])] }))
  }

  /** "Удалить данные расширения": back to the defaults, off. */
  reset(): StoredState {
    return this.update(() => ({ ...EMPTY_STATE, settings: {}, hidden: [], approved: [] }))
  }

  decisionsFor(postId: number): OwnerDecisions {
    const s = this.store.read()
    const pick = (keys: string[]) =>
      new Set(keys.filter((k) => k.startsWith(`${postId}:`)).map((k) => Number(k.slice(k.indexOf(":") + 1))))
    return { hidden: pick(s.hidden), approved: pick(s.approved) }
  }

  private update(fn: (s: StoredState) => StoredState): StoredState {
    const next = fn(this.store.read())
    this.store.write(next)
    return next
  }
}
