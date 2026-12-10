/**
 * The installation state, like the backend's `extension_installation` row plus what the delivery
 * service keeps: on/off, settings, the webhook signing secret, what was delivered (the cursor) and
 * the domain check. Off by default. Turning it off keeps everything, so turning it on again picks up
 * where it stopped; only `reset` deletes it.
 *
 * The file holds the signing secret, so it is written with mode 0600 and lives in .data/ (ignored
 * by git). SEOMEOW_SITE_SYNC_SECRET, when set, wins over the stored secret and is never written.
 */
import { randomBytes } from "node:crypto"
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import { ignoredSettings, isSettingKey, parseSetting, resolveSettings, SettingsError } from "./settings.js"
import type { CursorEntry, SiteSyncSettings, VerificationState } from "./types.js"

export interface StoredState {
  enabled: boolean
  settings: Record<string, unknown>
  secret?: string
  cursor: Record<string, CursorEntry>
  verification?: VerificationState
}

const empty = (): StoredState => ({ enabled: false, settings: {}, cursor: {} })

export interface StateStore {
  read(): StoredState
  write(state: StoredState): void
}

export function memoryStore(initial: StoredState = empty()): StateStore {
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
        return empty()
      }
      const data = JSON.parse(raw) as Partial<StoredState>
      return {
        enabled: data.enabled === true,
        settings: data.settings && typeof data.settings === "object" ? data.settings : {},
        ...(typeof data.secret === "string" ? { secret: data.secret } : {}),
        cursor: data.cursor && typeof data.cursor === "object" ? data.cursor : {},
        ...(data.verification && typeof data.verification.token === "string" ? { verification: data.verification } : {}),
      }
    },
    write(state) {
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
      renameSync(tmp, path)
      chmodSync(path, 0o600)
    },
  }
}

export function newSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`
}

export interface InstallationOptions {
  /** SEOMEOW_SITE_SYNC_SECRET: overrides the stored secret, never stored. */
  envSecret?: string
  /** SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1: http on loopback addresses is accepted. */
  allowLocal?: boolean
}

export class Installation {
  constructor(
    private readonly store: StateStore,
    readonly options: InstallationOptions = {},
  ) {}

  state(): StoredState {
    return this.store.read()
  }

  isEnabled(): boolean {
    return this.store.read().enabled
  }

  settings(): SiteSyncSettings {
    return resolveSettings(this.store.read().settings, this.options.allowLocal)
  }

  /** Stored settings this run ignores, with the reason (see `ignoredSettings`). */
  ignoredSettings(): Record<string, string> {
    return ignoredSettings(this.store.read().settings, this.options.allowLocal)
  }

  /** The signing secret. Created on the first enable and kept when turned off. */
  secret(): string | undefined {
    return this.options.envSecret || this.store.read().secret
  }

  /** On: creates the signing secret the first time; settings, secret and cursor from before stay. */
  enable(): StoredState {
    return this.update((s) => ({ ...s, enabled: true, secret: s.secret ?? newSecret() }))
  }

  /** Off: nothing is fetched or sent; settings, secret, cursor and the domain check stay. */
  disable(): StoredState {
    return this.update((s) => ({ ...s, enabled: false }))
  }

  set(key: string, value: unknown): StoredState {
    if (!isSettingKey(key)) throw new SettingsError(`unknown setting: ${key}`)
    const parsed = parseSetting(key, value, this.options.allowLocal)
    return this.update((s) => ({ ...s, settings: { ...s.settings, [key]: parsed } }))
  }

  unset(key: string): StoredState {
    if (!isSettingKey(key)) throw new SettingsError(`unknown setting: ${key}`)
    return this.update((s) => {
      const settings = { ...s.settings }
      delete settings[key]
      return { ...s, settings }
    })
  }

  /** A new signing secret: the receiver must get the new one too. */
  rotateSecret(): StoredState {
    return this.update((s) => ({ ...s, secret: newSecret() }))
  }

  cursor(): Record<string, CursorEntry> {
    return this.store.read().cursor
  }

  record(slug: string, entry: CursorEntry | null): void {
    this.update((s) => {
      const cursor = { ...s.cursor }
      if (entry) cursor[slug] = entry
      else delete cursor[slug]
      return { ...s, cursor }
    })
  }

  verification(): VerificationState | undefined {
    return this.store.read().verification
  }

  setVerification(v: VerificationState): void {
    this.update((s) => ({ ...s, verification: v }))
  }

  /** "Удалить данные расширения": defaults, off, no secret, nothing delivered, no domain check. */
  reset(): StoredState {
    return this.update(() => empty())
  }

  private update(fn: (s: StoredState) => StoredState): StoredState {
    const next = fn(this.store.read())
    this.store.write(next)
    return next
  }
}
