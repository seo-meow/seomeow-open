/**
 * Command line of the avatar service. Exit codes: 0 ok, 1 error, 2 configuration or usage,
 * 3 the extension is off, 4 a value this version does not build (readers' mode).
 *
 *   status                          on/off, settings, provider, saved posts
 *   enable | disable | reset        off keeps the settings and the saved posts; reset deletes the state
 *   set <key> <value> | unset <key> keys: visibility, sources, analysis_reports, persona_strictness
 *   index                           fetch every post through the public API and save it locally
 *   ask "<question>" [--k 8]        an answer from the posts with links (no key: the most relevant posts)
 *   report [--views telegram] [--with-model]   themes, tone, evolution, what resonates, ideas
 *   serve [--port 8790]             a private chat page on http://127.0.0.1:<port>
 *   forget                          delete the saved posts (settings stay)
 *   demo                            the whole flow on a made-up blog, offline, its own state
 *
 * Common: --blog <channel|host|url>, --source api|fixture, --json, --max-posts N (500), --max-pages N (40).
 * The blog: `index --blog X` saves X in the state file and every later command uses it; --blog on
 * another command applies to that command only; SEOMEOW_AVATAR_BLOG is used only while none is saved.
 * There is no default blog: without one, the commands that need it stop with exit 2.
 * extensions/avatar/.env is read (the real environment wins over it).
 */
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { channelSubdomain } from "@seomeow/sdk"

import type { AskResult } from "./answer.js"
import { FIXTURE_BLOG, fixtureBlogFetch } from "./fixtures.js"
import { withDotEnv } from "./env.js"
import { checkBlogUrl, resilientFetch } from "./net.js"
import { chooseProvider, ConfigError, mockProvider, type Provider, ProviderError } from "./providers.js"
import type { Report } from "./report.js"
import { defaultReportPath, startServer } from "./server.js"
import { AvatarService, BlogError, ExtensionOffError, NotBuiltError } from "./service.js"
import { fileStore, Installation, memoryStore, SettingsError, settingKeys } from "./state.js"

type Env = Record<string, string | undefined>
type Print = (s: string) => void

const HERE = join(import.meta.dirname, "..")

interface Args {
  cmd: string
  pos: string[]
  flags: Record<string, string>
}

function parseArgs(argv: string[]): Args {
  const [cmd = "status", ...rest] = argv
  const pos: string[] = []
  const flags: Record<string, string> = {}
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    if (a.startsWith("--")) {
      const next = rest[i + 1]
      if (next !== undefined && !next.startsWith("--")) {
        flags[a.slice(2)] = next
        i++
      } else flags[a.slice(2)] = "true"
    } else pos.push(a)
  }
  return { cmd, pos, flags }
}

function num(a: Args, k: string, d: number): number {
  const v = a.flags[k]
  if (v === undefined) return d
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1) throw new SettingsError(`--${k} must be a positive integer`)
  return n
}

const EXAMPLE_BLOG = "themistervo.seomeow.com"

const BLOG_FROM = {
  flag: "--blog, this command only",
  saved: "saved by npm run index",
  env: "SEOMEOW_AVATAR_BLOG",
  fixture: "made-up blog, offline",
} as const

export interface ChosenBlog {
  blog: string
  from: "flag" | "saved" | "env" | "fixture"
  note?: string
}

/**
 * --blog wins for one command; otherwise the blog `index` saved; otherwise SEOMEOW_AVATAR_BLOG.
 * Null when none is set: the caller refuses instead of guessing a channel.
 */
export function chooseBlog(flag: string | undefined, saved: string | undefined, fromEnv: string | undefined): ChosenBlog | null {
  const envBlog = fromEnv?.trim() ? checkBlogUrl(fromEnv.trim()) : undefined
  saved = saved ? checkBlogUrl(saved) : undefined
  if (flag !== undefined) {
    if (flag === "true" || !flag.trim()) throw new SettingsError("--blog needs a value: a channel username, blog host or blog URL")
    const b = checkBlogUrl(flag.trim())
    return { blog: b, from: "flag", ...(saved && saved !== b ? { note: `--blog ${b} is used for this command; the saved blog stays ${saved} (npm run index -- --blog ${b} switches it)` } : {}) }
  }
  if (saved) return { blog: saved, from: "saved", ...(envBlog && envBlog !== saved ? { note: `SEOMEOW_AVATAR_BLOG=${envBlog} differs from the blog saved by index (${saved}); using ${saved}. To switch: npm run index -- --blog ${envBlog}` } : {}) }
  if (envBlog) return { blog: envBlog, from: "env" }
  return null
}

export interface Deps {
  /** A .env file to read (the command line passes extensions/avatar/.env; tests pass their own or none). */
  envFile?: string
  provider?: Provider
  fetch?: typeof fetch
  installation?: Installation
  now?: () => Date
  /** serve: called with the running server instead of waiting forever (tests). */
  onServe?: (server: import("node:http").Server) => Promise<void>
}

export function printAnswer(r: AskResult, print: Print): void {
  print(r.answer)
  if (r.mode === "model" && r.sources.length) {
    print("")
    print("Источники:")
    r.sources.forEach((s, i) => print(`  ${i + 1}) ${s.title} (${s.date}) ${s.url}`))
  } else if (r.sources.length) {
    print("")
    r.sources.forEach((s, i) => print(`  ${i + 1}) ${s.url}`))
  }
  print("")
  print(`mode: ${r.mode}; provider: ${r.provider}; sent to the model: ${r.sent_chars} characters${r.note ? `; ${r.note}` : ""}`)
}

export function printReport(r: Report, files: { json: string; md: string; html: string }, print: Print): void {
  print(`report: ${r.channel}, ${r.posts} posts${r.period ? ` ${r.period.from}..${r.period.to}` : ""}, built: ${r.built.join(", ")}`)
  if (r.themes) print(`themes: ${r.themes.words.slice(0, 8).map((t) => `${t.label} (${t.posts})`).join(", ")}`)
  if (r.tone) for (const s of r.tone.summary) print(`tone: ${s}`)
  if (r.evolution) for (const s of r.evolution.summary) print(`evolution: ${s}`)
  if (r.resonance) print(r.resonance.available ? `resonance: ${r.resonance.posts_with_views} posts with views; top: ${r.resonance.top.slice(0, 3).map((t) => `${t.title} (${t.views}, x${t.vs_month})`).join("; ")}` : `resonance: ${r.resonance.why}`)
  if (r.ideas) r.ideas.items.forEach((i, n) => print(`idea ${n + 1} (${r.ideas!.method}): ${i.idea} - ${i.why}`))
  for (const n of r.notes) print(`note: ${n}`)
  print(`files: ${files.html}`)
  print(`       ${files.md}`)
  print(`       ${files.json}`)
}

export async function main(argv: string[], baseEnv: Env = process.env, print: Print = console.log, deps: Deps = {}): Promise<number> {
  const a = parseArgs(argv)
  try {
    const dot = deps.envFile ? withDotEnv(baseEnv, deps.envFile) : { env: baseEnv, file: null, added: [] as string[] }
    const env = dot.env
    const demo = a.cmd === "demo"
    const asJson = a.flags.json === "true"
    const source = a.flags.source ?? env.SEOMEOW_AVATAR_SOURCE ?? (demo ? "fixture" : "api")
    if (source !== "api" && source !== "fixture") throw new SettingsError("--source: api or fixture")
    if (source === "fixture" && a.flags.blog) throw new SettingsError("--source fixture uses the made-up blog demo-avatar.seomeow.com; drop --blog")
    const dataRoot = env.SEOMEOW_AVATAR_DATA ?? join(HERE, ".data")
    const outRoot = env.SEOMEOW_AVATAR_OUT ?? join(HERE, "out")
    const installation = deps.installation ?? (demo ? new Installation(memoryStore()) : new Installation(fileStore(env.SEOMEOW_AVATAR_STATE ?? join(dataRoot, "state.json"))))
    // The blog: --blog for this command, else the one `index` saved, else SEOMEOW_AVATAR_BLOG.
    // There is no built-in default, so the posts never silently come from somebody else's channel.
    const chosen = source === "fixture" ? { blog: FIXTURE_BLOG, from: "fixture" as const } : chooseBlog(a.flags.blog, installation.blog, env.SEOMEOW_AVATAR_BLOG)
    const blog = chosen?.blog
    if (chosen?.note && !asJson) print(`note: ${chosen.note}`)
    const needBlog = (): string => {
      if (blog) return blog
      throw new SettingsError(`no blog set up. Run once: npm run index -- --blog <channel|host|url> (for example ${EXAMPLE_BLOG}); the next commands use it`)
    }
    const fetchImpl = deps.fetch ?? (source === "fixture" ? fixtureBlogFetch() : resilientFetch())
    const keyOf = (b: string): string => {
      if (demo || source === "fixture") return "demo"
      try {
        return channelSubdomain(new URL(b).hostname.split(".")[0]!)
      } catch {
        return "channel"
      }
    }
    const outDirOf = (b: string) => a.flags.out ?? join(outRoot, keyOf(b))
    let provider: Provider | undefined = deps.provider
    // readOnly: status only reads the saved posts, so a broken provider setting does not hide them.
    const service = (readOnly = false) => {
      const b = needBlog()
      if (!readOnly) provider ??= chooseProvider(env)
      return new AvatarService({
        blog: b,
        installation,
        provider: provider ?? mockProvider(),
        dataDir: join(dataRoot, keyOf(b)),
        outDir: outDirOf(b),
        fetch: fetchImpl,
        maxPosts: num(a, "max-posts", Number(env.SEOMEOW_AVATAR_MAX_POSTS ?? 500)),
        maxPages: num(a, "max-pages", Number(env.SEOMEOW_AVATAR_MAX_PAGES ?? 40)),
        now: deps.now,
      })
    }

    switch (a.cmd) {
      case "status": {
        let p: string
        try {
          const pr = deps.provider ?? chooseProvider(env)
          p = `${pr.id} (${pr.model})${pr.demo ? " - demo mode, no key: answers list the most relevant posts, the report is computed by code" : ""}`
        } catch (e) {
          p = `not usable: ${(e as Error).message}`
        }
        const saved = blog ? service(true).savedCorpus() : null
        print(`avatar: ${installation.enabled ? "on" : "off (default)"}`)
        print(`blog: ${chosen ? `${chosen.blog} (${BLOG_FROM[chosen.from]})` : "not set: npm run index -- --blog <channel|host|url>"}`)
        print(`settings: ${JSON.stringify(installation.raw())}`)
        print(`provider: ${p}`)
        print(`env file: ${dot.file ? `${dot.file} (${dot.added.length ? `used: ${dot.added.join(", ")}` : "nothing new in it"})` : deps.envFile ? `none at ${deps.envFile} (copy .env.example to .env to set keys there)` : "not read"}`)
        if (blog) {
          print(`saved posts: ${saved ? `${saved.posts.length} (collected ${saved.collected_at})` : "none yet (npm run index)"}`)
          print(`reports: ${outDirOf(blog)}`)
        }
        return 0
      }
      case "enable":
        installation.enable()
        print(`avatar is on with the saved settings. Next: ${installation.blog ? "npm run index" : "npm run index -- --blog <channel|host|url>"}, then npm run ask -- "<question>" or npm run report`)
        return 0
      case "disable":
        installation.disable()
        print("avatar is off: nothing is fetched, answered or built. Settings and saved posts are kept.")
        return 0
      case "reset":
        installation.reset()
        print("state deleted (settings and on/off). Saved posts stay until npm run cli -- forget.")
        return 0
      case "set": {
        const [k, ...value] = a.pos
        if (!k || value.length === 0) throw new SettingsError(`usage: set <key> <value>; keys: ${settingKeys().join(", ")}`)
        print(`${k} = ${JSON.stringify(installation.set(k, value.join(" ")))}`)
        return 0
      }
      case "unset":
        if (!a.pos[0]) throw new SettingsError("usage: unset <key>")
        installation.unset(a.pos[0])
        print(`${a.pos[0]} reset to default`)
        return 0
      case "forget":
        service().forget()
        print("saved posts deleted. Settings stay.")
        return 0
      case "index": {
        const c = await service().refresh()
        if (source === "api" && blog) installation.setBlog(blog)
        if (asJson) print(JSON.stringify({ posts: c.posts.length, listed: c.listed, excluded: { ads: c.excluded.ads.length, violation: c.excluded.violation.length, failed: c.excluded.failed.length }, truncated: c.truncated }, null, 2))
        else {
          print(`saved ${c.posts.length} posts of ${c.listed} listed (left out: ads ${c.excluded.ads.length}, hidden ${c.excluded.violation.length}, failed ${c.excluded.failed.length})${c.truncated ? `; warning: only the latest ${c.max_posts}` : ""}`)
          if (source === "api") print(`blog saved: ${blog}; ask, report and serve use it until the next npm run index -- --blog <another>`)
        }
        return 0
      }
      case "ask": {
        const q = a.pos.join(" ")
        if (!q.trim()) throw new SettingsError('usage: ask "<question>"')
        const r = await service().ask(q, num(a, "k", 8))
        if (asJson) print(JSON.stringify(r, null, 2))
        else printAnswer(r, print)
        return 0
      }
      case "report": {
        const views = a.flags.views ?? "none"
        if (views !== "none" && views !== "telegram") throw new SettingsError("--views: none or telegram")
        const { report, files } = await service().report({ views, withModel: a.flags["with-model"] === "true" })
        if (asJson) print(JSON.stringify(report, null, 2))
        else printReport(report, files, print)
        return 0
      }
      case "serve": {
        const port = num(a, "port", Number(env.SEOMEOW_AVATAR_PORT ?? 8790))
        const s = service()
        if (!installation.enabled) print("warning: avatar is off; the page opens but answers 403 until npm run enable")
        const server = await startServer(s, { blog: needBlog(), port, reportPath: defaultReportPath(outDirOf(needBlog())) })
        print(`avatar chat: http://127.0.0.1:${port} (only this computer; Ctrl+C stops it)`)
        if (deps.onServe) {
          await deps.onServe(server)
          server.close()
          return 0
        }
        await new Promise(() => undefined)
        return 0
      }
      case "demo": {
        installation.enable()
        const s = service()
        const c = await s.refresh()
        print(`demo: ${blog} (made-up blog, offline): ${c.posts.length} posts saved, ads ${c.excluded.ads.length} and hidden ${c.excluded.violation.length} left out`)
        for (const q of a.pos.length ? [a.pos.join(" ")] : ["как продвигать блог в поиске?", "что посоветуешь про кофе?", "сколько стоит квартира?"]) {
          print("")
          print(`> ${q}`)
          printAnswer(await s.ask(q), print)
        }
        print("")
        const { report, files } = await s.report({ views: "telegram" })
        printReport(report, files, print)
        return 0
      }
      default:
        print(`unknown command "${a.cmd}": status, enable, disable, reset, set, unset, index, ask, report, serve, forget, demo`)
        return 2
    }
  } catch (e) {
    if (e instanceof ExtensionOffError) {
      print(`${e.message}. Nothing was fetched, answered or built.`)
      return 3
    }
    if (e instanceof NotBuiltError) {
      print(`not built: ${e.message}`)
      return 4
    }
    if (e instanceof SettingsError || e instanceof ConfigError) {
      print(`error: ${e.message}`)
      return 2
    }
    if (e instanceof ProviderError) {
      print(`model provider error: ${e.message}. The posts are saved; fix the provider settings, or unset the model key and OPENAI_BASE_URL (in the environment and in .env) to get the list of the most relevant posts`)
      return 1
    }
    if (e instanceof BlogError) {
      print(`blog error: ${e.message}`)
      return 1
    }
    print(`error: ${(e as Error).message}`)
    return 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2), process.env, console.log, { envFile: join(HERE, ".env") }).then((code) => {
    if (code !== 0 || process.argv[2] !== "serve") process.exit(code)
  })
}
