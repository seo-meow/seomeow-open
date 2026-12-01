import { chmodSync, cpSync, readFileSync } from "node:fs"
import { build } from "esbuild"

const pkg = JSON.parse(readFileSync("package.json", "utf8"))

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  conditions: ["source"],
  // The scaffold code and the manifest validator are bundled; npm deps stay external.
  external: Object.keys(pkg.dependencies),
  banner: { js: "#!/usr/bin/env node" },
  logLevel: "info",
})
chmodSync("dist/index.js", 0o755)
cpSync("../../templates/extension", "dist/template", {
  recursive: true,
  filter: (src) => !/(?:^|[\\/])(?:node_modules|\.DS_Store|\.env)$/.test(src),
})
cpSync("../../templates/block-starter", "dist/template-block", {
  recursive: true,
  filter: (src) => !/(?:^|[\\/])(?:node_modules|\.DS_Store|\.env|\.data|public|\.wrangler|\.vercel|\.gitignore)$/.test(src),
})
