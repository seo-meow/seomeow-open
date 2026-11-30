import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

export const SITE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
export const REPO_DIR = join(SITE_DIR, "..")
export const INDEX_FILE = join(REPO_DIR, "registry", "index.json")

/**
 * Builds the marketplace into `outDir` (default `site/dist`):
 *   app.js         bundled site code (with the <seomeow-feed> element for the live preview)
 *   registry.json  copy of registry/index.json, read by app.js at runtime
 *   index.html, styles.css, llms.txt, fonts/, assets/  a self-contained copy for static hosting
 * `site/index.html` itself loads `dist/app.js`, so the site also works served from the repo root.
 */
export async function buildSite(outDir = join(SITE_DIR, "dist"), { quiet = false } = {}): Promise<void> {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const buildId = Date.now().toString(36)
  await build({
    define: { __SITE_BUILD__: JSON.stringify(buildId) },
    entryPoints: [join(SITE_DIR, "src", "app.ts")],
    outfile: join(outDir, "app.js"),
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    conditions: ["source"],
    legalComments: "none",
    logLevel: quiet ? "silent" : "info",
  })
  const index = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as { count: number }
  copyFileSync(INDEX_FILE, join(outDir, "registry.json"))
  copyFileSync(join(SITE_DIR, "styles.css"), join(outDir, "styles.css"))
  copyFileSync(join(SITE_DIR, "llms.txt"), join(outDir, "llms.txt"))
  for (const dir of ["fonts", "assets"]) cpSync(join(SITE_DIR, dir), join(outDir, dir), { recursive: true })
  writeFileSync(join(outDir, "meta.json"), `${JSON.stringify(siteMeta(), null, 2)}\n`)
  // Self-contained copy: static tags with content hashes instead of the dev cache-buster.
  const hash = (file: string) => createHash("sha1").update(readFileSync(join(outDir, file))).digest("hex").slice(0, 8)
  const html = readFileSync(join(SITE_DIR, "index.html"), "utf8")
    .replace('href="styles.css" data-bust', `href="styles.css?v=${hash("styles.css")}"`)
    .replace(/<script data-app>[\s\S]*?<\/script>/, `<script src="app.js?v=${hash("app.js")}" defer></script>`)
  writeFileSync(join(outDir, "index.html"), html)
  if (!quiet) console.log(`Site built in ${outDir}: ${index.count} extension(s).`)
}

/**
 * When each extension entered the catalog: the date of the commit that added its manifest.
 * Manifests not committed yet count as added now. Feeds the "recently added" shelf.
 */
export function siteMeta(): { added: Record<string, string> } {
  const dir = join(REPO_DIR, "registry", "extensions")
  const index = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as { extensions: { id: string }[] }
  const now = new Date().toISOString()
  const added: Record<string, string> = {}
  for (const { id } of index.extensions) {
    const file = join(dir, id, "extension.yaml")
    let date = ""
    try {
      if (existsSync(join(REPO_DIR, ".git"))) {
        date = execFileSync("git", ["log", "--diff-filter=A", "--format=%aI", "--", file], { cwd: REPO_DIR, encoding: "utf8" })
          .trim()
          .split("\n")
          .pop() ?? ""
      }
    } catch {
      date = ""
    }
    added[id] = date || now
  }
  return { added }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildSite()
}
