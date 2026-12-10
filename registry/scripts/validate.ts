import { loadRegistry } from "../src/index.js"
import { EXTENSIONS_DIR } from "./paths.js"

const { extensions, errors } = loadRegistry(EXTENSIONS_DIR)
if (errors.length > 0) {
  console.error(`Registry has ${errors.length} problem(s):`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}
console.log(`Registry OK: ${extensions.length} extension(s) valid.`)
