/**
 * The settings are the manifest's own (registry/extensions/jobs/extension.yaml), checked with the
 * registry's validator, so the service and the catalog cannot drift apart.
 */
import { join } from "node:path"

import { loadRegistry, validateSettings } from "@seomeow/registry"
import type { ExtensionManifest } from "@seomeow/sdk"

export interface JobsSettings {
  valid_days: number
  scan_posts: number
  rewrite_with_model: boolean
}

export class SettingsError extends Error {}

const REGISTRY = join(import.meta.dirname, "..", "..", "..", "registry", "extensions")
let cache: ExtensionManifest | undefined

export function manifest(): ExtensionManifest {
  cache ??= loadRegistry(REGISTRY).extensions.find((e) => e.id === "jobs")!
  return cache
}

/** Settings from strings (CLI flags, environment), with the manifest's defaults. */
export function checkSettings(input: Record<string, string | boolean | number | undefined>): JobsSettings {
  const props = manifest().settings!.properties as Record<string, { type?: string; default?: unknown }>
  const out: Record<string, unknown> = {}
  for (const [k, p] of Object.entries(props)) {
    const raw = input[k]
    if (raw === undefined) {
      out[k] = p.default
      continue
    }
    if (p.type === "integer") {
      const n = typeof raw === "number" ? raw : Number(raw)
      out[k] = Number.isInteger(n) ? n : raw
    } else if (p.type === "boolean") out[k] = raw === true || raw === "true" ? true : raw === false || raw === "false" ? false : raw
    else out[k] = raw
  }
  const r = validateSettings(manifest().settings, out)
  if (!r.valid) throw new SettingsError(r.errors.join("; "))
  return out as unknown as JobsSettings
}
