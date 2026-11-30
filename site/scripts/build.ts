import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"
import { DEFAULT_SITE_URL, siteUrl } from "../src/config.js"

export const SITE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
export const REPO_DIR = join(SITE_DIR, "..")
export const INDEX_FILE = join(REPO_DIR, "registry", "index.json")

/**
 * Builds the marketplace into `outDir` (default `site/dist`):
 *   app.js         bundled site code (with the <seomeow-feed> element for the live preview)
 *   registry.json  copy of registry/index.json, read by app.js at runtime
 *   index.html, tokens.css, styles.css, llms.txt, fonts/, assets/  a self-contained copy for static hosting
 * `site/index.html` itself loads `dist/app.js`, so the site also works served from the repo root.
 * `url` is the public address of the marketplace (env SITE_URL, else DEFAULT_SITE_URL from
 * src/config.ts): it becomes the canonical link in index.html and replaces the default in llms.txt.
 */
export async function buildSite(
  outDir = join(SITE_DIR, "dist"),
  { quiet = false, url = process.env.SITE_URL }: { quiet?: boolean; url?: string } = {},
): Promise<void> {
  const base = siteUrl(url)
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
  for (const css of ["tokens.css", "styles.css"]) copyFileSync(join(SITE_DIR, css), join(outDir, css))
  writeFileSync(join(outDir, "llms.txt"), readFileSync(join(SITE_DIR, "llms.txt"), "utf8").replaceAll(DEFAULT_SITE_URL, base))
  for (const dir of ["fonts", "assets"]) cpSync(join(SITE_DIR, dir), join(outDir, dir), { recursive: true })
  writeFileSync(join(outDir, "meta.json"), `${JSON.stringify(siteMeta(), null, 2)}\n`)
  // Self-contained copy: static tags with content hashes instead of the dev cache-buster.
  const hash = (file: string) => createHash("sha1").update(readFileSync(join(outDir, file))).digest("hex").slice(0, 8)
  const html = readFileSync(join(SITE_DIR, "index.html"), "utf8")
    .replace('href="tokens.css" data-bust', `href="tokens.css?v=${hash("tokens.css")}"`)
    .replace('href="styles.css" data-bust', `href="styles.css?v=${hash("styles.css")}"`)
    .replace(/<script data-app>[\s\S]*?<\/script>/, `<script src="app.js?v=${hash("app.js")}" defer></script>`)
    .replace("</head>", `<link rel="canonical" href="${base}/">\n<meta property="og:url" content="${base}/">\n</head>`)
  writeFileSync(join(outDir, "index.html"), html)
  if (!quiet) console.log(`Site built in ${outDir} for ${base}: ${index.count} extension(s).`)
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
