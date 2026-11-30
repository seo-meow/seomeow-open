import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { ExtensionManifest, RegistryIndex } from "@seomeow/sdk"
import { validateManifestText } from "./validate.js"

export const MANIFEST_FILE = "extension.yaml"

export interface LoadedRegistry {
  extensions: ExtensionManifest[]
  /** `<id>/extension.yaml: <problem>` */
  errors: string[]
}

/** Read and validate every `<dir>/<id>/extension.yaml`. */
export function loadRegistry(extensionsDir: string): LoadedRegistry {
  const extensions: ExtensionManifest[] = []
  const errors: string[] = []
  const seen = new Set<string>()

  for (const entry of readdirSync(extensionsDir).sort()) {
    const folder = join(extensionsDir, entry)
    if (!statSync(folder).isDirectory()) continue
    const file = join(folder, MANIFEST_FILE)
    if (!existsSync(file)) {
      errors.push(`${entry}/: missing ${MANIFEST_FILE}`)
      continue
    }
    const result = validateManifestText(readFileSync(file, "utf8"))
    if (!result.valid || !result.manifest) {
      errors.push(...result.errors.map((e) => `${entry}/${MANIFEST_FILE}: ${e}`))
      continue
    }
    const manifest = result.manifest
    if (manifest.id !== entry) {
      errors.push(`${entry}/${MANIFEST_FILE}: id "${manifest.id}" must equal the folder name "${entry}"`)
      continue
    }
    if (seen.has(manifest.id)) {
      errors.push(`${entry}/${MANIFEST_FILE}: duplicate id "${manifest.id}"`)
      continue
    }
    seen.add(manifest.id)
    extensions.push(manifest)
  }
  // A fork names an extension that is in the catalog, and never itself.
  for (const manifest of extensions) {
    const from = manifest.forked_from
    if (from === undefined) continue
    if (from === manifest.id) errors.push(`${manifest.id}/${MANIFEST_FILE}: /forked_from: must name another extension, not itself`)
    else if (!seen.has(from)) errors.push(`${manifest.id}/${MANIFEST_FILE}: /forked_from: no extension "${from}" in the registry`)
  }
  return { extensions, errors }
}

/** Build the catalog index. Deterministic: no timestamps, sorted by id. */
export function buildIndex(extensions: ExtensionManifest[]): RegistryIndex {
  const sorted = [...extensions].sort((a, b) => a.id.localeCompare(b.id))
  return { schema_version: 1, count: sorted.length, extensions: sorted }
}
