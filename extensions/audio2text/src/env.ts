/**
 * Reads the extension's own `.env` (extensions/audio2text/.env, made from .env.example) so a key or a
 * setting written there is used, not silently ignored. No dependency: KEY=VALUE lines, `#` comments,
 * an optional `export `, values in single or double quotes. The real environment wins over the file,
 * and an empty value in the file counts as unset. Values are never printed.
 */
import { readFileSync } from "node:fs"

type Env = Record<string, string | undefined>

export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2]!
    const q = value[0]
    if ((q === '"' || q === "'") && value.lastIndexOf(q) > 0) value = value.slice(1, value.lastIndexOf(q))
    else value = value.replace(/\s+#.*$/, "").trim()
    out[m[1]!] = value
  }
  return out
}

export interface DotEnv {
  env: Env
  /** The file that was read, or null when there is none. */
  file: string | null
  /** How many values the file added (names only are known to the caller, never values). */
  added: string[]
}

/** `env` plus the values of `path` that `env` does not set already. A missing file is not an error. */
export function withDotEnv(env: Env, path: string): DotEnv {
  let text: string
  try {
    text = readFileSync(path, "utf8")
  } catch {
    return { env, file: null, added: [] }
  }
  const merged: Env = { ...env }
  const added: string[] = []
  for (const [k, v] of Object.entries(parseDotEnv(text))) {
    if (v === "" || (merged[k] !== undefined && merged[k] !== "")) continue
    merged[k] = v
    added.push(k)
  }
  return { env: merged, file: path, added }
}
