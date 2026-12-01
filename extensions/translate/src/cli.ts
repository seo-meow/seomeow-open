/**
 * Command line of the translate service. Exit codes: 0 ok, 1 error, 2 configuration or usage,
 * 3 the extension is off, 4 a confirmation is needed (the archive).
 *
 *   status                         on/off, settings, provider, stored translations
 *   enable | disable | reset       off keeps settings and translations and removes the pages
 *   set <key> <value> | unset <key>
 *   estimate [--limit N]           characters a translation would send, no model call
 *   translate [--limit N] [--slug s ...] [--force]
 *   sync [--confirm]               what the settings ask for (new posts; the archive after --confirm)
 *   build                          pages from stored translations, no model call
 *   serve [--port 8790] [--demo]   the pages on http://127.0.0.1:<port>/
 *   demo [--posts N] [--languages en,de]   the whole flow in out/demo with its own state
 *
 * Common: --blog <channel|host|url>, --source api|fixture, --public-base <url>.
 */
import { rmSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { FIXTURE_BLOG, fixtureBlogFetch } from "./fixtures.js"
import { checkBlogUrl, resilientFetch } from "./net.js"
import { chooseProvider, ConfigError, type Provider } from "./providers.js"
import { startServer } from "./server.js"
import { BlogError, ConfirmationNeeded, ExtensionOffError, Translator } from "./service.js"
import { fileStore, Installation, memoryStore, SettingsError } from "./state.js"
import { TranslationStore } from "./translate.js"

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
  /** serve: resolves with the server so tests can close it. */
  onServer?: (s: import("node:http").Server) => void
}

export async function main(argv: string[], env: Env = process.env, print: Print = console.log, deps: Deps = {}): Promise<number> {
  const a = parseArgs(argv)
  const out = (rel: string) => join(env.SEOMEOW_TRANSLATE_OUT ?? join(HERE, "out"), rel)
  try {
    const source = flag(a, "source") ?? env.SEOMEOW_TRANSLATE_SOURCE ?? "api"
    if (source !== "api" && source !== "fixture") throw new SettingsError("--source: api or fixture")
    if (source === "fixture" && flag(a, "blog")) throw new SettingsError("--source fixture uses the made-up blog demo-blog.seomeow.com; drop --blog")
    const blog = source === "fixture" ? FIXTURE_BLOG : checkBlogUrl(flag(a, "blog") ?? env.SEOMEOW_TRANSLATE_BLOG ?? "https://alexandr-palchikov.seomeow.com")
    const fetchImpl = deps.fetch ?? (source === "fixture" ? fixtureBlogFetch() : resilientFetch())
    const demo = a.cmd === "demo"
    const dataDir = demo ? out("demo") : (env.SEOMEOW_TRANSLATE_DATA ?? join(HERE, ".data"))
    const installation =
      deps.installation ?? (demo ? new Installation(memoryStore()) : new Installation(fileStore(env.SEOMEOW_TRANSLATE_STATE ?? join(dataDir, "state.json"))))
    const store = new TranslationStore(join(dataDir, "translations"))
    const siteDir = demo ? out("demo/site") : out("site")
    const maxChars = env.SEOMEOW_TRANSLATE_MAX_CHARS ? Number(env.SEOMEOW_TRANSLATE_MAX_CHARS) : undefined
    const minChars = env.SEOMEOW_TRANSLATE_MIN_CHARS ? Number(env.SEOMEOW_TRANSLATE_MIN_CHARS) : undefined
    const makeService = () => {
      const provider = deps.provider ?? chooseProvider(env)
      return { provider, svc: new Translator({ blog, installation, store, siteDir, provider, fetch: fetchImpl, publicBase: flag(a, "public-base"), maxChars, minChars }) }
    }
    const json = (v: unknown) => print(JSON.stringify(v, null, 2))

    switch (a.cmd) {
      case "status": {
        let provider: string
        try {
          const p = chooseProvider(env)
          provider = `${p.id} (${p.model})${p.demo ? " - demo mode, no key: pages are marked and carry noindex" : ""}`
        } catch (e) {
          provider = `not usable: ${(e as Error).message}`
        }
        const raw = installation.raw()
        const langs = Array.isArray(raw.languages) ? (raw.languages as string[]) : []
        print(`translate: ${installation.enabled ? "on" : "off (default)"}`)
        print(`blog: ${blog}`)
        print(`provider: ${provider}`)
        print(`settings: ${JSON.stringify(raw)}`)
        for (const l of langs) print(`stored translations ${l}: ${store.list(l).length}`)
        if (!langs.length) print("next: npm run cli -- set languages en,de")
        return 0
      }
      case "enable":
        installation.enable()
        print(
          Array.isArray(installation.raw().languages)
            ? "translate is on with the saved settings. Pages: npm run build (no model call)"
            : "translate is on. Next: npm run cli -- set languages en,de; npm run estimate; npm run translate -- --limit 3",
        )
        return 0
      case "disable":
        installation.disable()
        rmSync(siteDir, { recursive: true, force: true })
        print("translate is off: pages removed, nothing is fetched or translated. Settings and stored translations are kept.")
        return 0
      case "reset":
        installation.reset()
        rmSync(dataDir, { recursive: true, force: true })
        rmSync(siteDir, { recursive: true, force: true })
        print("state, translations and pages deleted")
        return 0
      case "set": {
        const [key, ...value] = a.pos
        if (!key || value.length === 0) throw new SettingsError("usage: set <key> <value>")
        const v = installation.set(key, value.join(" "))
        print(`${key} = ${JSON.stringify(v)}`)
        return 0
      }
      case "unset":
        if (!a.pos[0]) throw new SettingsError("usage: unset <key>")
        installation.unset(a.pos[0])
        print(`${a.pos[0]} reset to default`)
        return 0
      case "estimate":
        json(await makeService().svc.estimate(num(a, "limit", 20)))
        return 0
      case "translate": {
        const { svc } = makeService()
        const report = await svc.translate({ slugs: a.flags.slug, limit: num(a, "limit", 3), force: flag(a, "force") === "true" })
        json(report)
        print(`pages: ${siteDir} (npm run serve)`)
        return report.failed.length && !report.translated.length && !report.kept.length ? 1 : 0
      }
      case "sync": {
        const res = await makeService().svc.sync({ confirm: flag(a, "confirm") === "true" })
        json(res)
        return 0
      }
      case "build": {
        const files = await makeService().svc.build()
        print(installation.enabled ? `${files.length} files in ${siteDir}` : "off: no pages")
        return 0
      }
      case "serve": {
        const dir = flag(a, "demo") ? out("demo/site") : out("site")
        const port = num(a, "port", Number(env.SEOMEOW_TRANSLATE_PORT ?? 8790))
        const server = await startServer(dir, port)
        print(`serving ${dir} on http://127.0.0.1:${port}/ (Ctrl+C to stop)`)
        deps.onServer?.(server)
        return await new Promise<number>((resolve) => server.on("close", () => resolve(0)))
      }
      case "demo": {
        rmSync(out("demo"), { recursive: true, force: true })
        installation.enable()
        installation.set("languages", flag(a, "languages") ?? "en,de")
        installation.set("glossary", flag(a, "glossary") ?? "SeoMeow,Telegram")
        if (flag(a, "source-language")) installation.set("source_language", flag(a, "source-language")!)
        const { svc, provider } = makeService()
        print(`demo: ${blog}, provider ${provider.id} (${provider.model})${provider.demo ? " - no key, demo translations" : ""}`)
        const report = await svc.translate({ limit: num(a, "posts", 3) })
        const { writeFileSync } = await import("node:fs")
        writeFileSync(out("demo/report.json"), `${JSON.stringify(report, null, 2)}\n`)
        json(report)
        print(`pages: ${siteDir}; report: ${out("demo/report.json")}; open them with: npm run serve -- --demo`)
        return report.translated.length + report.kept.length > 0 ? 0 : 1
      }
      default:
        print(`unknown command "${a.cmd}": status, enable, disable, reset, set, unset, estimate, translate, sync, build, serve, demo`)
        return 2
    }
  } catch (e) {
    if (e instanceof ExtensionOffError) {
      print(`${e.message}. Nothing was fetched or translated.`)
      return 3
    }
    if (e instanceof ConfirmationNeeded) {
      print(e.message)
      const est = (e as ConfirmationNeeded & { estimate?: unknown }).estimate
      if (est) print(JSON.stringify(est, null, 2))
      return 4
    }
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then((code) => process.exit(code))
}
