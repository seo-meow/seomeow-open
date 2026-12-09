import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"
import { DEFAULT_LOGIN_URL, DEFAULT_SITE_URL, feedbackApiBase, githubBlobUrl, showGithubLinks, siteLoginUrl, siteUrl } from "../src/config.js"
import { DOCS } from "../src/docs.js"
import { buildDemos } from "./demos.js"
import { buildDocs } from "./docs.js"

export const SITE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
export const REPO_DIR = join(SITE_DIR, "..")
export const INDEX_FILE = join(REPO_DIR, "registry", "index.json")

/**
 * Builds the marketplace into `outDir` (default `site/dist`):
 *   app.js         bundled site code (with the <seomeow-feed> element for the live preview)
 *   registry.json  copy of registry/index.json, read by app.js at runtime
 *   index.html, tokens.css, styles.css, llms.txt, fonts/, assets/  a self-contained copy for static hosting
 * `site/index.html` itself loads `dist/app.js`, so the site also works served from the repo root.
 *   docs/<slug>.html, docs/docs.js  repository docs as site pages (site/src/docs.ts, scripts/docs.ts)
 *   manifests/<id>.yaml, schema/extension.schema.json  manifest files the pages link to
 *   demo/<id>/      live examples behind "See an example" (scripts/demos.ts); `demos: false` skips them
 *   fd-demo.js      fake-door counting for the demo pages (src/fakedoor-demo.ts), added to each of them
 * `url` is the public address of the marketplace (env SITE_URL, else DEFAULT_SITE_URL from
 * src/config.ts): it becomes the canonical link in index.html and replaces the default in llms.txt.
 * `showGithub` (env SITE_SHOW_GITHUB_LINKS, default off) shows links to GitHub (the repository is
 * public). `feedbackApi` (env SITE_FEEDBACK_API_BASE) is where the
 * feedback form posts; the fake-door events go to `<feedbackApi>/events` (workers/fake-door).
 */
export async function buildSite(
  outDir = join(SITE_DIR, "dist"),
  {
    quiet = false,
    url = process.env.SITE_URL,
    showGithub = showGithubLinks(process.env.SITE_SHOW_GITHUB_LINKS),
    feedbackApi = process.env.SITE_FEEDBACK_API_BASE,
    login = process.env.SITE_LOGIN_URL,
    demos = true,
  }: { quiet?: boolean; url?: string; showGithub?: boolean; feedbackApi?: string; login?: string; demos?: boolean } = {},
): Promise<void> {
  const base = siteUrl(url)
  const feedbackBase = feedbackApiBase(feedbackApi)
  const loginHref = siteLoginUrl(login, base)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const buildId = Date.now().toString(36)
  const define = {
    __SITE_BUILD__: JSON.stringify(buildId),
    __SITE_SHOW_GITHUB_LINKS__: JSON.stringify(showGithub),
    __SITE_FEEDBACK_API_BASE__: JSON.stringify(feedbackBase),
    __SITE_URL__: JSON.stringify(base),
    __SITE_LOGIN_URL__: JSON.stringify(loginHref),
  }
  await build({
    define,
    entryPoints: [join(SITE_DIR, "src", "docs-page.ts")],
    outfile: join(outDir, "docs", "docs.js"),
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    legalComments: "none",
    logLevel: quiet ? "silent" : "info",
  })
  await build({
    define,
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
  const index = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as { count: number; extensions: { id: string }[] }
  copyFileSync(INDEX_FILE, join(outDir, "registry.json"))
  for (const css of ["tokens.css", "styles.css"]) copyFileSync(join(SITE_DIR, css), join(outDir, css))
  writeFileSync(join(outDir, "llms.txt"), llmsText(readFileSync(join(SITE_DIR, "llms.txt"), "utf8"), base, showGithub))
  for (const dir of ["fonts", "assets"]) cpSync(join(SITE_DIR, dir), join(outDir, dir), { recursive: true })
  writeFileSync(join(outDir, "meta.json"), `${JSON.stringify(siteMeta(), null, 2)}\n`)
  mkdirSync(join(outDir, "manifests"), { recursive: true })
  for (const { id } of index.extensions) {
    copyFileSync(join(REPO_DIR, "registry", "extensions", id, "extension.yaml"), join(outDir, "manifests", `${id}.yaml`))
  }
  mkdirSync(join(outDir, "schema"), { recursive: true })
  copyFileSync(join(REPO_DIR, "registry", "schema", "extension.schema.json"), join(outDir, "schema", "extension.schema.json"))
  // Self-contained copy: static tags with content hashes instead of the dev cache-buster.
  const hash = (file: string) => createHash("sha1").update(readFileSync(join(outDir, file))).digest("hex").slice(0, 8)
  const version = (file: string) => `?v=${hash(file)}`
  buildDocs({ repoDir: REPO_DIR, outDir, showGithub, assetVersion: version, loginUrl: loginHref })
  let html = readFileSync(join(SITE_DIR, "index.html"), "utf8")
    .replace('href="tokens.css" data-bust', `href="tokens.css?v=${hash("tokens.css")}"`)
    .replace('href="styles.css" data-bust', `href="styles.css?v=${hash("styles.css")}"`)
    .replace(/<script data-app>[\s\S]*?<\/script>/, `<script src="app.js?v=${hash("app.js")}" defer></script>`)
    .replace("</head>", `<link rel="canonical" href="${base}/">\n<meta property="og:url" content="${base}/">\n</head>`)
  html = html.replaceAll('href="dist/docs/index.html"', 'href="docs/index.html"')
  // «Войти» returns to this build's address (or goes to SITE_LOGIN_URL).
  html = html.replaceAll(`href="${DEFAULT_LOGIN_URL.replaceAll("&", "&amp;")}"`, `href="${loginHref.replaceAll("&", "&amp;")}"`)
  if (!showGithub) html = withoutGithubLinks(html)
  writeFileSync(join(outDir, "index.html"), html)
  if (demos) {
    await buildDemos(outDir, { quiet, siteUrl: base })
    await build({
      define,
      entryPoints: [join(SITE_DIR, "src", "fakedoor-demo.ts")],
      outfile: join(outDir, "fd-demo.js"),
      bundle: true,
      minify: true,
      format: "iife",
      target: "es2020",
      conditions: ["source"],
      legalComments: "none",
      logLevel: quiet ? "silent" : "info",
    })
    injectDemoTracker(outDir)
  }
  if (!quiet) {
    console.log(
      `Site built in ${outDir} for ${base}: ${index.count} extension(s), ${DOCS.length} doc page(s), GitHub links ${showGithub ? "on" : "off"}, feedback API ${feedbackBase ?? "not set"}.`,
    )
  }
}

/**
 * Adds `<script src="<relative>/fd-demo.js" defer>` to every HTML page under `<outDir>/demo`, so a
 * press of a demo's call to action is counted (src/fakedoor-demo.ts). Returns the pages changed.
 */
export function injectDemoTracker(outDir: string): string[] {
  const changed: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith(".html")) {
        const html = readFileSync(path, "utf8")
        if (html.includes("fd-demo.js") || !html.includes("</body>")) continue
        const depth = relative(outDir, dirname(path)).split(sep).length
        const tag = `<script src="${"../".repeat(depth)}fd-demo.js" defer></script>`
        writeFileSync(path, html.replace(/<\/body>(?![\s\S]*<\/body>)/, `${tag}\n</body>`))
        changed.push(path)
      }
    }
  }
  const demoDir = join(outDir, "demo")
  if (existsSync(demoDir)) walk(demoDir)
  return changed
}

/** index.html without links to the (private) repository: the nav link goes, the noscript note points to registry.json. */
export function withoutGithubLinks(html: string): string {
  return html
    .replace(/\s*<a [^>]*data-repo[^>]*>[^<]*<\/a>/g, "")
    .replace(/<a href="https:\/\/github\.com\/seo-meow\/seomeow-open\/tree\/main\/registry\/extensions">registry\/extensions<\/a>/, '<a href="registry.json">registry.json</a>')
}

/**
 * llms.txt for the built site: the public address instead of the default, and links to the docs
 * pages of this site instead of GitHub while GitHub links are off.
 */
export function llmsText(text: string, base: string, showGithub: boolean): string {
  let out = text.replaceAll(DEFAULT_SITE_URL, base)
  if (showGithub) return out
  for (const doc of DOCS) out = out.replaceAll(`(${githubBlobUrl(doc.source)})`, `(${base}/docs/${doc.slug}.html)`)
  return out
    .replaceAll(`(${githubBlobUrl("registry/index.json")})`, `(${base}/registry.json)`)
    .replaceAll(`(${githubBlobUrl("registry/schema/extension.schema.json")})`, `(${base}/schema/extension.schema.json)`)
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
