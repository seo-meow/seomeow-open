/**
 * Command line of the book service. Exit codes: 0 ok, 1 error, 2 configuration or usage,
 * 3 the extension is off, 4 a confirmation is needed (editing with a real model).
 *
 *   status                          on/off, settings, provider, browser, EPUBCheck
 *   enable | disable | reset        off keeps the settings and the books already built
 *   set <key> <value> | unset <key> keys: scope.from, scope.to, scope.tags, structure, editing,
 *                                   formats, cover, language
 *   estimate                        posts, characters, pages, what is left out; no model, no files
 *   build [--confirm]               the book: EPUB, print HTML, PDF (with a headless Chromium)
 *   demo                            the whole flow on a made-up blog, offline, its own state
 *
 * Common: --blog <channel|host|url>, --source api|fixture, --out <dir>, --title, --author,
 * --cover-file <jpg|png>, --no-images, --max-posts N (default 400), --max-pages N (default 60).
 * Story: --plan story|thematic|chronological (this run's structure), --story-plan <story-plan.json>
 * (a saved plan, no model call), --story-posts MIN-MAX (default 12-60), --voice-file <txt> (style
 * rules for titles and bridges), --exclude-words <txt> (one word per line: posts with any of them
 * stay out; keep that file outside the repository).
 * When a limit cuts the book, estimate and build print a "warning:" line saying "the first N of M".
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { channelSubdomain } from "@seomeow/sdk"

import { FIXTURE_BLOG, fixtureBlogFetch, fixtureGetWithBody } from "./fixtures.js"
import { checkBlogUrl, resilientFetch } from "./net.js"
import { findChrome } from "./print.js"
import { chooseProvider, ConfigError, type Provider } from "./providers.js"
import { BlogError, type BuildReport, BookService, ConfirmationNeeded, ExtensionOffError } from "./service.js"
import { fileStore, Installation, memoryStore, SettingsError, settingKeys, type Structure } from "./state.js"
import { StoryError, type StoryPlanFile } from "./story.js"

type Env = Record<string, string | undefined>
type Print = (s: string) => void

const HERE = join(import.meta.dirname, "..")

interface Args {
  cmd: string
  pos: string[]
  flags: Record<string, string[]>
}

function parseArgs(argv: string[]): Args {
  const [cmd = "status", ...rest] = argv
  const pos: string[] = []
  const flags: Record<string, string[]> = {}
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!
    if (a.startsWith("--")) {
      const key = a.slice(2)
      const next = rest[i + 1]
      if (next !== undefined && !next.startsWith("--")) {
        ;(flags[key] ??= []).push(next)
        i++
      } else (flags[key] ??= []).push("true")
    } else pos.push(a)
  }
  return { cmd, pos, flags }
}

const flag = (a: Args, k: string) => a.flags[k]?.at(-1)
const num = (a: Args, k: string, d: number) => {
  const v = flag(a, k)
  if (v === undefined) return d
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1) throw new SettingsError(`--${k} must be a positive integer`)
  return n
}

export interface Deps {
  provider?: Provider
  fetch?: typeof fetch
  installation?: Installation
  /** null: no browser (tests). */
  chrome?: string | null
  now?: () => Date
}

function warn(r: { warnings: string[] }, print: Print): void {
  for (const w of r.warnings) print(`warning: ${w}`)
}

function summary(r: BuildReport, dir: string, print: Print): void {
  print(`book: ${r.posts}${r.truncated ? ` of ${r.matched} matching` : ""} posts, ${r.chars} characters, about ${r.pages_a5} A5 pages, ${r.plan.chapters.length} chapters (${r.plan.method})`)
  if (r.plan.left_out) print(`story: ${r.plan.chapters.reduce((n, c) => n + c.posts, 0)} posts in the story, ${r.plan.left_out.length} left out; plan saved to ${join(dir, "story-plan.json")}`)
  if (r.excluded_by_words) print(`left out by --exclude-words: ${r.excluded_by_words}`)
  if (r.model_usage) print(`model: ${r.model_usage.calls} calls, ${r.model_usage.prompt_tokens} + ${r.model_usage.completion_tokens} tokens${r.model_usage.cost_usd !== null ? `, ${r.model_usage.cost_usd.toFixed(4)} USD` : ""}`)
  print(`left out: ads ${r.excluded.ads}, hidden ${r.excluded.violation}, forwarded ${r.excluded.forwarded}, outside the period ${r.excluded.out_of_period}, failed ${r.excluded.failed}`)
  print(`editing: ${r.editing} with ${r.provider}${r.demo && r.editing !== "as_is" ? " - demo, no model: only extra spaces removed" : ""}; ${JSON.stringify(r.edits)}`)
  for (const o of r.outputs) print(`  ${join(dir, o.file)}  ${Math.round(o.bytes / 1024)} KB${o.pages ? `, ${o.pages} pages` : ""}`)
  if (r.epub_check) print(`EPUB structure check: ${r.epub_check.ok ? "ok" : `FAILED: ${r.epub_check.errors.join("; ")}`}`)
  if (r.epubcheck) print(`EPUBCheck: ${r.epubcheck.ran ? (r.epubcheck.ok ? "no errors" : "errors, see report.json") : r.epubcheck.output}`)
  for (const n of r.not_done) print(`not done: ${n}`)
  print(`report: ${join(dir, "report.json")}`)
  warn(r, print)
}

export async function main(argv: string[], env: Env = process.env, print: Print = console.log, deps: Deps = {}): Promise<number> {
  const a = parseArgs(argv)
  try {
    const source = flag(a, "source") ?? env.SEOMEOW_BOOK_SOURCE ?? (a.cmd === "demo" ? "fixture" : "api")
    if (source !== "api" && source !== "fixture") throw new SettingsError("--source: api or fixture")
    if (source === "fixture" && flag(a, "blog")) throw new SettingsError("--source fixture uses the made-up blog demo-book.seomeow.com; drop --blog")
    const blog = source === "fixture" ? FIXTURE_BLOG : checkBlogUrl(flag(a, "blog") ?? env.SEOMEOW_BOOK_BLOG ?? "https://alexandr-palchikov.seomeow.com")
    const fetchImpl = deps.fetch ?? (source === "fixture" ? fixtureBlogFetch() : resilientFetch())
    const demo = a.cmd === "demo"
    const dataDir = env.SEOMEOW_BOOK_DATA ?? join(HERE, ".data")
    const installation = deps.installation ?? (demo ? new Installation(memoryStore()) : new Installation(fileStore(env.SEOMEOW_BOOK_STATE ?? join(dataDir, "state.json"))))
    const outRoot = env.SEOMEOW_BOOK_OUT ?? join(HERE, "out")
    const sub = (() => {
      try {
        return channelSubdomain(new URL(blog).hostname.split(".")[0]!)
      } catch {
        return "book"
      }
    })()
    const outDir = flag(a, "out") ?? join(outRoot, demo ? "demo" : sub)
    const chrome = deps.chrome !== undefined ? deps.chrome : findChrome(env)
    const readText = (k: string) => {
      const f = flag(a, k)
      if (!f) return undefined
      try {
        return readFileSync(f, "utf8")
      } catch (e) {
        throw new SettingsError(`--${k} ${f}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`)
      }
    }
    const planFlag = flag(a, "plan")
    if (planFlag !== undefined && !["story", "thematic", "chronological"].includes(planFlag)) throw new SettingsError("--plan: story, thematic or chronological")
    const storyPosts = flag(a, "story-posts")
    const range = storyPosts ? /^(\d+)-(\d+)$/.exec(storyPosts) : null
    if (storyPosts && (!range || Number(range[1]) < 4 || Number(range[1]) > Number(range[2]))) throw new SettingsError("--story-posts: MIN-MAX, for example 20-40 (MIN at least 4)")
    const storyPlanText = readText("story-plan")
    let storyPlan: StoryPlanFile | undefined
    if (storyPlanText !== undefined)
      try {
        storyPlan = JSON.parse(storyPlanText) as StoryPlanFile
        if (!Array.isArray(storyPlan.chapters)) throw new Error("no chapters")
      } catch (e) {
        throw new SettingsError(`--story-plan: not a story plan (${(e as Error).message})`)
      }
    const excludeWords = readText("exclude-words")
      ?.split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, "").trim())
      .filter(Boolean)
    const makeService = () => {
      const provider = deps.provider ?? (storyPlan && !env.SEOMEOW_BOOK_PROVIDER ? chooseProvider({ ...env, SEOMEOW_BOOK_PROVIDER: env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY || env.OPENAI_BASE_URL ? undefined : "mock" }) : chooseProvider(env))
      return new BookService({
        blog,
        installation,
        provider,
        outDir,
        fetch: fetchImpl,
        getWithBody: source === "fixture" ? fixtureGetWithBody() : undefined,
        chrome,
        epubcheckJar: env.SEOMEOW_BOOK_EPUBCHECK,
        maxPosts: num(a, "max-posts", Number(env.SEOMEOW_BOOK_MAX_POSTS ?? 400)),
        maxPages: num(a, "max-pages", Number(env.SEOMEOW_BOOK_MAX_PAGES ?? 60)),
        maxChars: env.SEOMEOW_BOOK_MAX_CHARS ? Number(env.SEOMEOW_BOOK_MAX_CHARS) : undefined,
        images: flag(a, "no-images") !== "true",
        title: flag(a, "title"),
        author: flag(a, "author"),
        coverFile: flag(a, "cover-file"),
        now: deps.now,
        structure: planFlag as Structure | undefined,
        storyPlan,
        story: { ...(range ? { minPosts: Number(range[1]), maxPosts: Number(range[2]) } : {}), voice: readText("voice-file") },
        excludeWords,
      })
    }
    const json = (v: unknown) => print(JSON.stringify(v, null, 2))

    switch (a.cmd) {
      case "status": {
        let provider: string
        try {
          const p = chooseProvider(env)
          provider = `${p.id} (${p.model})${p.demo ? " - demo mode, no key: editing only removes extra spaces, chapters by tags" : ""}`
        } catch (e) {
          provider = `not usable: ${(e as Error).message}`
        }
        print(`book: ${installation.enabled ? "on" : "off (default)"}`)
        print(`blog: ${blog}`)
        print(`settings: ${JSON.stringify(installation.raw())}`)
        print(`provider: ${provider}`)
        print(`browser for PDF and the PNG cover: ${chrome ?? "none found (HTML only; set SEOMEOW_BOOK_CHROME)"}`)
        print(`EPUBCheck: ${env.SEOMEOW_BOOK_EPUBCHECK ?? "not set (the built-in structure check still runs)"}`)
        print(`output: ${outDir}`)
        return 0
      }
      case "enable":
        installation.enable()
        print("book is on with the saved settings. Next: npm run estimate, then npm run build")
        return 0
      case "disable":
        installation.disable()
        print("book is off: nothing is fetched or built. Settings and the books already built are kept.")
        return 0
      case "reset":
        installation.reset()
        print("state deleted (settings and on/off). Built books in out/ are left alone; delete them yourself if you want.")
        return 0
      case "set": {
        const [key, ...value] = a.pos
        if (!key || value.length === 0) throw new SettingsError(`usage: set <key> <value>; keys: ${settingKeys().join(", ")}`)
        const v = installation.set(key, value.join(" "))
        print(`${key} = ${JSON.stringify(v)}`)
        return 0
      }
      case "unset":
        if (!a.pos[0]) throw new SettingsError("usage: unset <key>")
        installation.unset(a.pos[0])
        print(`${a.pos[0]} reset to default`)
        return 0
      case "estimate": {
        const e = await makeService().estimate()
        json(e)
        warn(e, print)
        return 0
      }
      case "build": {
        const report = await makeService().build({ confirm: flag(a, "confirm") === "true" })
        summary(report, outDir, print)
        return report.epub_check && !report.epub_check.ok ? 1 : 0
      }
      case "demo": {
        installation.enable()
        installation.set("formats", flag(a, "formats") ?? "epub,pdf,print_pdf")
        if (flag(a, "structure")) installation.set("structure", flag(a, "structure")!)
        if (flag(a, "editing")) installation.set("editing", flag(a, "editing")!)
        const report = await makeService().build({ confirm: flag(a, "confirm") === "true" })
        print(`demo: ${blog} (made-up blog, offline)`)
        summary(report, outDir, print)
        return report.epub_check && !report.epub_check.ok ? 1 : 0
      }
      default:
        print(`unknown command "${a.cmd}": status, enable, disable, reset, set, unset, estimate, build, demo`)
        return 2
    }
  } catch (e) {
    if (e instanceof ExtensionOffError) {
      print(`${e.message}. Nothing was fetched or built.`)
      return 3
    }
    if (e instanceof ConfirmationNeeded) {
      print(e.message)
      print(JSON.stringify(e.estimate, null, 2))
      return 4
    }
    if (e instanceof SettingsError || e instanceof ConfigError) {
      print(`error: ${e.message}`)
      return 2
    }
    if (e instanceof StoryError) {
      print(`story plan: ${e.message}`)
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
  main(process.argv.slice(2)).then((code) => process.exit(code))
}
