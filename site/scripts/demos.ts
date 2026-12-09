import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { gzipSync } from "node:zlib"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

import { buildCrosspostDemo } from "../../extensions/crosspost/src/demo.js"

import { loadDemo } from "../../extensions/comments/src/demo-site.js"
import { jsonLdScript } from "../../extensions/comments/src/render.js"

import { loadAvatarDemo, renderAvatarDemo } from "../demo-pages/avatar.js"
import { renderCommentsDemo } from "../demo-pages/comments.js"
import { renderEmbedDemo } from "../demo-pages/embed.js"
import { buildDemoPages } from "../demo-pages/index.js"
import { insightsDemoHtml } from "../insights-demo/report.js"
import { siteUrl } from "../src/config.js"

const SITE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
const REPO_DIR = join(SITE_DIR, "..")

/**
 * The live examples the extension pages link to ("See an example"), into `<outDir>/demo/`:
 *   jobs/<channel>/  the vacancy sites of the demo channels, built by the jobs service from the saved
 *                    copies of their t.me/s feeds (extensions/jobs/demo/*.json): no network, no key,
 *                    the same vacancy addresses on every build; in showcase mode (contacts masked,
 *                    noindex, no apply button, canonical at <siteUrl>/demo/jobs/<channel>/)
 *   book/            samples made by the book service on its made-up demo blog (site/demos/book/)
 *   avatar/          report.html: the avatar service run offline on its made-up demo blog (answers to
 *                    the demo questions and the analysis), page in site/demo-pages/avatar.ts
 *   embed/           the real widget (packages/embed) showing a real blog's latest posts, live
 *   comments/        one post of a real blog with its Telegram discussion as the list in HTML, built by
 *                    the comments service from the saved copy in extensions/comments/demo/
 *   translate/, rss/, ai-alt/, audio2text/, site-sync/, custom-domain/, ads-erid/, indexnow/
 *                    pages from saved public data of real blogs, made by running each extension on
 *                    it (site/demo-pages/<id>.ts, data in site/demo-pages/data/<id>/)
 * Pages of avatar, embed and comments: site/demo-pages/ (result first, one connect button).
 *   insights/        the report on a real channel (Alexandr_Palchikov), rendered from the saved public
 *                    data in site/insights-demo/snapshot.json (npm run site:insights-snapshot)
 * Manifests link to them with paths relative to the site (`demo/jobs/execselect/?v=...`), so they
 * work on any address the site is served from, a subpath included.
 */
export async function buildDemos(outDir: string, { quiet = false, siteUrl: base = siteUrl() }: { quiet?: boolean; siteUrl?: string } = {}): Promise<string[]> {
  const demoDir = join(outDir, "demo")
  rmSync(demoDir, { recursive: true, force: true })
  mkdirSync(demoDir, { recursive: true })
  const built: string[] = []

  // jobs: the CLI builds one site per saved channel into a temporary folder.
  const tmp = mkdtempSync(join(tmpdir(), "seomeow-site-demos-"))
  try {
    const { main } = (await import(pathToFileURL(join(REPO_DIR, "extensions", "jobs", "src", "cli.ts")).href)) as {
      main: (argv: string[], env: Record<string, string | undefined>, print: (s: string) => void) => Promise<number>
    }
    const lines: string[] = []
    // Showcase: the posts' contacts masked, noindex, no apply button; canonical and og:url on this site.
    const code = await main(["demo", "--source", "snapshot", "--showcase", "--public-root", `${base}/demo/jobs`], { SEOMEOW_JOBS_OUT: tmp, SEOMEOW_JOBS_REWRITE: "false" }, (s) => lines.push(s))
    if (code !== 0) throw new Error(`jobs demo failed (${code}):\n${lines.join("\n")}`)
    const jobsDir = join(demoDir, "jobs")
    for (const entry of readdirSync(join(tmp, "demo"), { withFileTypes: true })) {
      if (entry.isDirectory()) {
        cpSync(join(tmp, "demo", entry.name), join(jobsDir, entry.name), { recursive: true })
        built.push(`jobs/${entry.name}`)
      }
    }
    cpSync(join(tmp, "demo", "index.html"), join(jobsDir, "index.html"))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }

  // comments: the service renders the saved discussion offline, the page shows it.
  mkdirSync(join(demoDir, "comments"), { recursive: true })
  writeFileSync(join(demoDir, "comments", "index.html"), renderCommentsDemo(await loadDemo(), jsonLdScript))
  built.push("comments")

  // Samples kept in the repository: book (EPUB, PDF).
  const samples = join(SITE_DIR, "demos")
  if (existsSync(samples)) {
    for (const entry of readdirSync(samples, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      cpSync(join(samples, entry.name), join(demoDir, entry.name), { recursive: true })
      built.push(entry.name)
    }
  }
  // avatar: the extension runs on its made-up demo blog offline; the page shows the answers and the report.
  const avatarTmp = mkdtempSync(join(tmpdir(), "seomeow-site-avatar-"))
  try {
    mkdirSync(join(demoDir, "avatar"), { recursive: true })
    writeFileSync(join(demoDir, "avatar", "report.html"), renderAvatarDemo(await loadAvatarDemo(avatarTmp)))
    built.push("avatar")
  } finally {
    rmSync(avatarTmp, { recursive: true, force: true })
  }
  buildCrosspostDemo(join(demoDir, "crosspost"))
  built.push("crosspost")

  // Pages from saved public data of a real blog, made by the extensions themselves (site/demo-pages).
  built.push(...buildDemoPages(demoDir))

  // insights: the report page from the saved snapshot.
  mkdirSync(join(demoDir, "insights"), { recursive: true })
  writeFileSync(join(demoDir, "insights", "index.html"), insightsDemoHtml())
  built.push("insights")

  // embed: the widget itself, from its source, next to its page; the page names its measured size.
  const widget = join(demoDir, "embed", "seomeow-embed.js")
  await build({
    entryPoints: [join(REPO_DIR, "packages", "embed", "src", "auto.ts")],
    outfile: widget,
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    conditions: ["source"],
    legalComments: "none",
    logLevel: quiet ? "silent" : "warning",
  })
  writeFileSync(join(demoDir, "embed", "index.html"), renderEmbedDemo({ gzipBytes: gzipSync(readFileSync(widget)).length }))
  built.push("embed")
  if (!quiet) console.log(`Demos built in ${demoDir}: ${built.join(", ")}.`)
  return built
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildDemos(join(SITE_DIR, "dist"))
}
