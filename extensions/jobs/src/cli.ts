/**
 * Command line of the jobs service. Exit codes: 0 ok, 1 error, 2 configuration or usage.
 *
 *   status                                  provider, settings, the default channel
 *   build --channel <name|host|url>         read the channel, write the site into out/site
 *   demo [--channel <name>] [--source fixture]   one site per demo channel into out/demo/<channel>/:
 *                                           execselect, talients and ZuliaLoikova (live public Telegram
 *                                           channels with vacancies; they have no SeoMeow blog, so the posts
 *                                           come from t.me/s/<channel>)
 *   snapshot --channel <name> --archive <file.json>  add a text archive [{id, date, text}] to the saved copy
 *   snapshot [--channel <name>] [--limit N|all]  save the demo channels' t.me/s feeds into demo/ (the
 *                                           marketplace builds its demo sites from them: demo --source snapshot);
 *                                           ZuliaLoikova is saved whole (its archive, 2019 on), the others 100 posts
 *
 * --limit N|all (telegram source and snapshot): how many latest t.me/s posts to read; "all" reads the whole
 * archive with a pause between pages and progress in the log.
 *   serve [--port 8791] [--demo]            the site on http://127.0.0.1:<port>/
 *
 * Common: --scan-posts N, --valid-days N, --public-base <url>,
 * --showcase (a public demo from a saved copy: masked contacts, noindex, no apply button, no JobPosting),
 * --public-root <url> (demo: each channel's site at <url>/<channel>),
 * --source auto (the blog API, then t.me/s/<channel> when there is no blog) | api | telegram | fixture.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { channelBaseUrl } from "@seomeow/sdk"

import { withDotEnv } from "./env.js"
import { FIXTURE_BLOG, FIXTURE_NOW, fixtureBlogFetch } from "./fixtures.js"
import { checkBlogUrl, resilientFetch } from "./net.js"
import { chooseProvider, ConfigError, noModel, type Provider } from "./model.js"
import { startServer } from "./server.js"
import { BlogError, buildPortal, type BuildReport } from "./service.js"
import { VACANCY_THRESHOLD } from "./detect.js"
import { type ArchivePost, mergeArchive, takeSnapshot } from "./snapshot.js"
import { CHANNEL_RE } from "./telegram.js"
import { checkSettings, SettingsError } from "./settings.js"

type Env = Record<string, string | undefined>
type Print = (s: string) => void

const HERE = join(import.meta.dirname, "..")
/** Live public Telegram channels that publish vacancies (no SeoMeow blog yet: read from t.me/s). */
export const DEMO_CHANNELS = ["execselect", "talients", "ZuliaLoikova"]
/** Demo channels saved with their whole archive: Zulia Loikova has published vacancies since 2019. */
export const ARCHIVE_CHANNELS = ["ZuliaLoikova"]

/** --limit: a positive integer or "all" (0 means all too). */
export function parseLimit(raw: string | undefined): number | "all" | undefined {
  if (raw === undefined) return undefined
  if (raw === "all" || raw === "0") return "all"
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) throw new SettingsError("--limit: a positive number or all")
  return n
}

/** "@name", "t.me/name", "https://t.me/s/name", "name" -> the Telegram username, if it is one. */
export function telegramName(raw: string): string | undefined {
  const m = /^(?:@|(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?)?([A-Za-z0-9_]{4,64})\/?$/i.exec(raw.trim())
  return m && CHANNEL_RE.test(m[1]!) ? m[1] : undefined
}

function parseArgs(argv: string[]): { cmd: string; flags: Record<string, string> } {
  const [cmd = "status", ...rest] = argv
  const flags: Record<string, string> = {}
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    if (!a.startsWith("--")) throw new SettingsError(`unexpected argument "${a}"`)
    const next = rest[i + 1]
    if (next !== undefined && !next.startsWith("--")) {
      flags[a.slice(2)] = next
      i++
    } else flags[a.slice(2)] = "true"
  }
  return { cmd, flags }
}

export interface Deps {
  provider?: Provider
  fetch?: typeof fetch
  now?: Date
  onServer?: (s: import("node:http").Server) => void
}

export async function main(argv: string[], env: Env = process.env, print: Print = console.log, deps: Deps = {}): Promise<number> {
  try {
    const { cmd, flags } = parseArgs(argv)
    const out = (rel: string) => join(env.SEOMEOW_JOBS_OUT ?? join(HERE, "out"), rel)
    // The demo channels have no SeoMeow blog: the demo reads their t.me/s feed unless told otherwise.
    const demoDefault = cmd === "demo" && !flags.channel ? "telegram" : "auto"
    const source = flags.source ?? env.SEOMEOW_JOBS_SOURCE ?? demoDefault
    if (!["auto", "api", "telegram", "snapshot", "fixture"].includes(source)) throw new SettingsError("--source: auto, api, telegram, snapshot or fixture")
    const settings = checkSettings({
      valid_days: flags["valid-days"] ?? env.SEOMEOW_JOBS_VALID_DAYS,
      scan_posts: flags["scan-posts"] ?? env.SEOMEOW_JOBS_SCAN_POSTS,
      rewrite_with_model: flags["rewrite-with-model"] ?? env.SEOMEOW_JOBS_REWRITE,
    })
    const limit = parseLimit(flags.limit ?? env.SEOMEOW_JOBS_LIMIT)
    const progress = (name: string) => (p: { posts: number; pages: number; before: number | null }) => {
      if (p.pages % 25 === 0) print(`${name}: ${p.pages} pages, ${p.posts} posts, down to post ${p.before}`)
    }
    const provider = () => deps.provider ?? (settings.rewrite_with_model ? chooseProvider(env) : noModel())
    const blogOf = (raw: string | undefined) => {
      if (source === "fixture") return FIXTURE_BLOG
      if (!raw) throw new SettingsError("--channel <name|host|url> is required (or SEOMEOW_JOBS_CHANNEL)")
      return checkBlogUrl(channelBaseUrl(raw))
    }
    const showcase = (flags.showcase ?? env.SEOMEOW_JOBS_SHOWCASE) === "true"
    const publicRoot = flags["public-root"] ?? env.SEOMEOW_JOBS_PUBLIC_ROOT
    const build = async (raw: string | undefined, siteDir: string, reportPath: string, publicBase = flags["public-base"] ?? env.SEOMEOW_JOBS_PUBLIC_BASE): Promise<BuildReport> => {
      const blog = blogOf(raw)
      const pr = provider()
      print(`build: ${raw ?? blog}, ${pr.demo ? "no model: rules and template descriptions (demo)" : `model ${pr.id} ${pr.model}`}`)
      const { report } = await buildPortal({
        blog,
        telegram: source === "fixture" || !raw ? undefined : telegramName(raw),
        source: source === "fixture" ? "api" : (source as "auto" | "api" | "telegram" | "snapshot"),
        provider: pr,
        outDir: siteDir,
        fetch: deps.fetch ?? (source === "fixture" ? fixtureBlogFetch() : resilientFetch()),
        scanPosts: settings.scan_posts,
        ...(limit !== undefined ? { readLimit: limit, onProgress: progress(raw ?? "") } : {}),
        validDays: settings.valid_days,
        publicBase,
        ...(showcase ? { showcase: true } : {}),
        now: deps.now ?? (source === "fixture" ? FIXTURE_NOW : undefined),
        log: print,
      })
      mkdirSync(join(reportPath, ".."), { recursive: true })
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
      print(
        `posts read ${report.posts_read} (${report.source === "telegram" ? "t.me/s" : "blog API"}); left out: ads ${report.excluded.ads.length}, hidden ${report.excluded.hidden.length}, not vacancies ${report.excluded.not_vacancy}, failed ${report.excluded.failed.length}`,
      )
      const near = report.excluded.not_vacancy_posts.filter((p) => p.score >= VACANCY_THRESHOLD).map((p) => p.slug.split("-")[0])
      const rest = report.excluded.not_vacancy_posts.filter((p) => p.score < VACANCY_THRESHOLD).map((p) => p.slug.split("-")[0])
      if (near.length) print(`not vacancies, though they scored as one (check these): ${near.join(", ")}`)
      if (rest.length) print(`not vacancies: ${rest.join(", ")}`)
      print(`vacancies ${report.vacancies}: open ${report.open}, closed ${report.closed}, stale ${report.stale}; complete for Google Jobs ${report.google_ready}`)
      if (report.model_errors.length) print(`model errors: ${report.model_errors.length} (rules used for those parts)`)
      print(report.site_written ? `site: ${siteDir} (${report.files} files); report: ${reportPath}` : `site: ${siteDir} not rewritten (posts failed to load); report: ${reportPath}`)
      return report
    }

    switch (cmd) {
      case "status": {
        let p: string
        try {
          const pr = provider()
          p = pr.demo ? "rules, no model (no key): fields by rules, template descriptions" : `${pr.id} (${pr.model})`
        } catch (e) {
          p = `not usable: ${(e as Error).message}`
        }
        print(`jobs: model ${p}`)
        print(`settings: ${JSON.stringify(settings)}`)
        print(`channel: ${env.SEOMEOW_JOBS_CHANNEL ?? "not set (npm run build -- --channel <name>)"}`)
        print(`demo: npm run demo (live channels ${DEMO_CHANNELS.join(", ")} from t.me/s, no key needed)`)
        return 0
      }
      case "build": {
        const report = await build(flags.channel ?? env.SEOMEOW_JOBS_CHANNEL, out("site"), out("report.json"))
        print("open: npm run serve")
        return report.vacancies > 0 && !report.excluded.failed.length ? 0 : 1
      }
      case "demo": {
        const channels = source === "fixture" ? ["demo-jobs"] : flags.channel ? [flags.channel] : DEMO_CHANNELS
        const done: { name: string; dir: string; report: BuildReport }[] = []
        for (const ch of channels) {
          const dir = telegramName(ch)?.toLowerCase() ?? "site"
          const base = publicRoot ? `${publicRoot.replace(/\/+$/, "")}/${dir}` : undefined
          done.push({ name: ch, dir, report: await build(ch, out(`demo/${dir}`), out(`demo/${dir}.report.json`), base ?? flags["public-base"] ?? env.SEOMEOW_JOBS_PUBLIC_BASE) })
        }
        writeFileSync(out("demo/index.html"), demoIndex(done))
        print(`open: npm run serve -- --demo (http://127.0.0.1:${env.SEOMEOW_JOBS_PORT ?? 8791}/)`)
        return done.every((d) => d.report.vacancies > 0 && !d.report.excluded.failed.length) ? 0 : 1
      }
      case "snapshot": {
        // --archive <file.json>: add a text archive [{id, date, text}] to the channel's saved copy (no network).
        if (flags.archive) {
          const name = telegramName(flags.channel ?? "")
          if (!name) throw new SettingsError("--archive needs --channel <name>")
          const r = mergeArchive(name, JSON.parse(readFileSync(flags.archive, "utf8")) as ArchivePost[])
          print(`snapshot: ${name}, ${r.posts} full posts + ${r.archive} from the archive -> ${r.file}`)
          return 0
        }
        // Saves the demo channels' t.me/s feeds for the marketplace demos (network; commit the files).
        for (const ch of flags.channel ? [flags.channel] : DEMO_CHANNELS) {
          const name = telegramName(ch)
          if (!name) throw new SettingsError(`--channel: not a Telegram channel: ${ch}`)
          const all = ARCHIVE_CHANNELS.some((c) => c.toLowerCase() === name.toLowerCase())
          const { file, posts } = await takeSnapshot(name, { fetch: deps.fetch ?? resilientFetch(), limit: limit ?? (all ? "all" : settings.scan_posts), onProgress: progress(name) })
          print(`snapshot: ${name}, ${posts} posts -> ${file}`)
        }
        return 0
      }
      case "serve": {
        const dir = flags.demo === "true" ? out("demo") : out("site")
        const port = Number(flags.port ?? env.SEOMEOW_JOBS_PORT ?? 8791)
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SettingsError("--port: 1-65535")
        const server = await startServer(dir, port)
        print(`serving ${dir} on http://127.0.0.1:${port}/ (Ctrl+C to stop)`)
        deps.onServer?.(server)
        return await new Promise<number>((resolve) => server.on("close", () => resolve(0)))
      }
      default:
        print(`unknown command "${cmd}": status, build, demo, snapshot, serve`)
        return 2
    }
  } catch (e) {
    if (e instanceof SettingsError || e instanceof ConfigError) {
      print(`error: ${e.message}`)
      return 2
    }
    if (e instanceof BlogError) {
      print(`blog error: ${e.message}`)
      return 1
    }
    print(`error: ${(e as Error).message}`)
    return 1
  }
}

/** out/demo/index.html: one card per demo site. */
function demoIndex(sites: { name: string; dir: string; report: BuildReport }[]): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
  const cards = sites
    .map((s) => `<li><a href="${esc(s.dir)}/"><b>${esc(s.report.channel)}</b><span>${s.report.open} открытых из ${s.report.vacancies}, ${s.report.source === "telegram" ? "лента t.me/s" : "блог SeoMeow"}</span></a></li>`)
    .join("\n")
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Демо: сайты вакансий</title>
<style>body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;color:#18181b;background:#f8f8f8}main{max-width:720px;margin:0 auto;padding:48px 20px}h1{font-size:2rem;color:#020618;margin:0 0 8px}p{color:#52525b}ul{list-style:none;padding:0;display:grid;gap:12px}a{display:grid;gap:4px;padding:20px 24px;background:#fff;border:1px solid #e5e7eb;border-radius:24px;text-decoration:none;color:inherit}a:hover{border-color:#d1d5dc}b{color:#020618;font-size:1.125rem}span{color:#71717a;font-size:.875rem}@media (prefers-color-scheme:dark){body{background:#000;color:#e5e5e5}h1,b{color:#fafafa}a{background:#171717;border-color:rgba(255,255,255,.1)}}</style></head>
<body><main><h1>Сайты вакансий из каналов</h1><p>Демо расширения jobs: по сайту на канал, собрано из публичных постов.</p><ul>
${cards}
</ul></main></body></html>
`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // extensions/jobs/.env (made from .env.example) is read; the real environment wins.
  main(process.argv.slice(2), withDotEnv(process.env, join(HERE, ".env")).env).then((code) => process.exit(code))
}
