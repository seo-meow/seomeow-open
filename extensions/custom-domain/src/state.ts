/**
 * Installations of the custom-domain extension, one per channel, like the backend's
 * `extension_installation` rows plus what the domain service keeps: on/off, the `domain` setting,
 * the TXT code, the last DNS check, the last HTTPS probe and a short history.
 *
 * Off by default. Turning it off keeps the domain, the code and the history, and takes the domain
 * off the edge at once; turning it on again keeps them but requires a fresh DNS check before the
 * domain goes back to the edge. `reset` deletes the installation ("Удалить данные расширения").
 *
 * No secret lives here (the TXT code is published by the owner), so the file is plain JSON in .data/.
 */
import { randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import type { DnsMethod } from "./dns.js"
import { DomainError, normalizeDomain } from "./domain.js"

export interface DnsRecordState {
  /** Order of events inside this installation (see InstallationRecord.rev). */
  rev: number
  ok: boolean
  domain: string
  method?: DnsMethod
  checkedAt: string
  problems: string[]
}

export type ProbeOutcome = "ok" | "edge_default_cert" | "cert_mismatch" | "wrong_blog" | "unreachable" | "http_error"

export interface ProbeState {
  rev: number
  outcome: ProbeOutcome
  domain: string
  checkedAt: string
  detail: string
}

export interface HistoryEntry {
  at: string
  event: "enabled" | "disabled" | "domain_set" | "domain_removed" | "dns_ok" | "dns_failed" | "lost" | "probe"
  detail?: string
}

export interface InstallationRecord {
  enabled: boolean
  enabledAt?: string
  /** A counter bumped by every change; a DNS pass counts only if its rev is above enabledRev (timestamps can tie). */
  rev: number
  enabledRev?: number
  settings: { domain?: string }
  token: string
  dns?: DnsRecordState
  probe?: ProbeState
  /** Set when a domain that was on the edge failed a re-check; cleared by the next pass. */
  lostAt?: string
  history: HistoryEntry[]
}

export interface StoredState {
  installations: Record<string, InstallationRecord>
}

export interface StateStore {
  read(): StoredState
  write(state: StoredState): void
}

const empty = (): StoredState => ({ installations: {} })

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
      return { installations: data.installations && typeof data.installations === "object" ? data.installations : {} }
    },
    write(state) {
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`)
      renameSync(tmp, path)
    },
  }
}

export const newToken = (): string => randomBytes(16).toString("hex")

const HISTORY_MAX = 50

export class ConflictError extends Error {}

/** All installations behind one store; every change is read-modify-write of the whole file. */
export class Registry {
  constructor(
    private readonly store: StateStore,
    private readonly now: () => number = Date.now,
  ) {}

  all(): Record<string, InstallationRecord> {
    return this.store.read().installations
  }

  get(channel: string): InstallationRecord | undefined {
    return this.store.read().installations[channel]
  }

  /** The record, created off with a fresh code on first use. */
  ensure(channel: string): InstallationRecord {
    return this.update(channel, (r) => r)
  }

  enable(channel: string): InstallationRecord {
    return this.update(channel, (r) => (r.enabled ? r : this.log({ ...r, enabled: true, enabledAt: this.iso(), enabledRev: r.rev, lostAt: undefined }, "enabled")))
  }

  disable(channel: string): InstallationRecord {
    return this.update(channel, (r) => (r.enabled ? this.log({ ...r, enabled: false }, "disabled") : r))
  }

  /** Sets `domain`. A domain bound to another channel is refused; a new domain needs a new DNS check. */
  setDomain(channel: string, input: unknown): InstallationRecord {
    const domain = normalizeDomain(input)
    for (const [other, rec] of Object.entries(this.all())) {
      if (other !== channel && rec.settings.domain === domain) throw new ConflictError(`${domain} is already the domain of another channel (${other})`)
    }
    return this.update(channel, (r) => (r.settings.domain === domain ? r : this.log({ ...r, settings: { ...r.settings, domain }, lostAt: undefined }, "domain_set", domain)))
  }

  removeDomain(channel: string): InstallationRecord {
    return this.update(channel, (r) => {
      if (!r.settings.domain) return r
      const settings = { ...r.settings }
      delete settings.domain
      return this.log({ ...r, settings, lostAt: undefined }, "domain_removed")
    })
  }

  recordDns(channel: string, dns: Omit<DnsRecordState, "checkedAt" | "rev">): InstallationRecord {
    return this.update(channel, (r) => {
      const wasLive = isLive(r)
      const next: InstallationRecord = { ...r, dns: { ...dns, rev: r.rev, checkedAt: this.iso() } }
      if (dns.ok) return this.log({ ...next, lostAt: undefined }, "dns_ok", dns.method)
      const failed = this.log(next, "dns_failed", dns.problems[0])
      return wasLive ? this.log({ ...failed, lostAt: this.iso() }, "lost", dns.problems[0]) : failed
    })
  }

  recordProbe(channel: string, probe: Omit<ProbeState, "checkedAt" | "rev">): InstallationRecord {
    return this.update(channel, (r) => this.log({ ...r, probe: { ...probe, rev: r.rev, checkedAt: this.iso() } }, "probe", probe.outcome))
  }

  /** "Удалить данные расширения": the installation is gone; a later enable starts with a new code. */
  reset(channel: string): void {
    const s = this.store.read()
    delete s.installations[channel]
    this.store.write(s)
  }

  private iso(): string {
    return new Date(this.now()).toISOString()
  }

  private log(r: InstallationRecord, event: HistoryEntry["event"], detail?: string): InstallationRecord {
    const entry: HistoryEntry = detail ? { at: this.iso(), event, detail } : { at: this.iso(), event }
    return { ...r, history: [...r.history, entry].slice(-HISTORY_MAX) }
  }

  private update(channel: string, fn: (r: InstallationRecord) => InstallationRecord): InstallationRecord {
    const s = this.store.read()
    const current = s.installations[channel] ?? { enabled: false, rev: 0, settings: {}, token: newToken(), history: [] }
    const base = { ...current, rev: current.rev ?? 0 }
    const changed = fn(base)
    const next = changed === base ? base : { ...changed, rev: base.rev + 1 }
    s.installations[channel] = next
    this.store.write(s)
    return next
  }
}

export type Status = "off" | "no_domain" | "pending_dns" | "dns_ok" | "active" | "lost"

/** A DNS pass counts only for the current domain and only if it came after the last enable. */
export function dnsPassed(r: InstallationRecord): boolean {
  const d = r.dns
  if (!r.enabled || !d?.ok || !r.settings.domain || d.domain !== r.settings.domain) return false
  return d.rev > (r.enabledRev ?? -1)
}

/** On the edge: the edge may route the domain and issue its certificate. */
export function isLive(r: InstallationRecord): boolean {
  return dnsPassed(r)
}

export function statusOf(r: InstallationRecord | undefined): Status {
  if (!r || !r.enabled) return "off"
  if (!r.settings.domain) return "no_domain"
  if (dnsPassed(r)) {
    const p = r.probe
    return p && p.outcome === "ok" && p.domain === r.settings.domain && p.rev > r.dns!.rev ? "active" : "dns_ok"
  }
  return r.lostAt ? "lost" : "pending_dns"
}

export { DomainError }
