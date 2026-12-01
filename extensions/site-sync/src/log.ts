/**
 * The delivery log: one JSON line per attempt in .data/deliveries.jsonl. It never holds the
 * secret, the signature header or the post body: event id, slug, action, attempt, outcome, HTTP
 * status, time, the target's origin and the page address the site answered with.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { dirname } from "node:path"

import type { DeliveryLogEntry } from "./types.js"

export interface DeliveryLog {
  append(entry: DeliveryLogEntry): void
  tail(n: number): DeliveryLogEntry[]
}

export function memoryLog(): DeliveryLog & { entries: DeliveryLogEntry[] } {
  const entries: DeliveryLogEntry[] = []
  return { entries, append: (e) => void entries.push(e), tail: (n) => entries.slice(-n) }
}

export function fileLog(path: string): DeliveryLog {
  return {
    append(entry) {
      mkdirSync(dirname(path), { recursive: true })
      appendFileSync(path, `${JSON.stringify(entry)}\n`)
    },
    tail(n) {
      let raw = ""
      try {
        raw = readFileSync(path, "utf8")
      } catch {
        return []
      }
      return raw
        .split("\n")
        .filter(Boolean)
        .slice(-n)
        .map((l) => JSON.parse(l) as DeliveryLogEntry)
    },
  }
}
