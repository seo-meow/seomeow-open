import { copyFileSync, mkdirSync, readFileSync } from "node:fs"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

const common = {
  bundle: true,
  minify: true,
  target: "es2020",
  conditions: ["source"],
  legalComments: "none",
  logLevel: "info",
}

mkdirSync("dist", { recursive: true })
// Script tag / CDN: registers the element and auto-inserts it from data-* attributes.
await build({ ...common, entryPoints: ["src/auto.ts"], outfile: "dist/seomeow-embed.js", format: "iife" })
// npm import: `import "@seomeow/embed"` registers <seomeow-feed>.
await build({ ...common, entryPoints: ["src/index.ts"], outfile: "dist/index.js", format: "esm", sourcemap: true })
copyFileSync("public/iframe.html", "dist/iframe.html")

const LIMIT = 15 * 1024
for (const file of ["dist/seomeow-embed.js", "dist/index.js"]) {
  const raw = readFileSync(file)
  const gz = gzipSync(raw, { level: 9 }).length
  console.log(`${file}: ${raw.length} B raw, ${gz} B gzip (${(gz / 1024).toFixed(2)} KB)`)
  if (gz > LIMIT) {
    console.error(`${file} is over the 15 KB gzip budget`)
    process.exit(1)
  }
}
