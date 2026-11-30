import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export const REGISTRY_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
export const EXTENSIONS_DIR = join(REGISTRY_DIR, "extensions")
export const INDEX_FILE = join(REGISTRY_DIR, "index.json")
