import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export const REGISTRY_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
export const EXTENSIONS_DIR = join(REGISTRY_DIR, "extensions")
export const INDEX_FILE = join(REGISTRY_DIR, "index.json")
/** Logins allowed in contributors and changelog by, each with where their commits are. */
export const CONTRIBUTORS_FILE = join(REGISTRY_DIR, "contributors.json")
