import { writeFileSync } from "node:fs"
import { buildIndex, loadRegistry } from "../src/index.js"
import { EXTENSIONS_DIR, INDEX_FILE } from "./paths.js"

const { extensions, errors } = loadRegistry(EXTENSIONS_DIR)
if (errors.length > 0) {
  console.error("Cannot build registry/index.json, fix these first:")
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}
const index = buildIndex(extensions)
writeFileSync(INDEX_FILE, `${JSON.stringify(index, null, 2)}\n`)
console.log(`Wrote registry/index.json: ${index.count} extension(s).`)
