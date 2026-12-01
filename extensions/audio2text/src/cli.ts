/**
 * Command line of the audio2text service. Exit codes: 0 ok, 1 error, 2 configuration or usage,
 * 3 the extension is off, 4 a confirmation is needed (the archive with a paid remote engine).
 *
 *   status                          on/off, settings, engine, stored transcripts
 *   enable | disable | reset        off removes the output and keeps settings and transcripts
 *   set <key> <value> | unset <key>
 *   scan [--limit N] [--slug s ...]               posts with a recording: kind, size, archive or new; no download
 *   transcribe [--limit N] [--slug s ...] [--force] [--confirm]
 *   build                           the blocks and the preview from stored transcripts, no engine call
 *   hide <slug> | show <slug>       hide one post's transcript (kept) or show it again
 *   forget                          delete the stored transcripts
 *   demo                            the whole flow on a made-up blog with the mock engine, in out/demo
 *
 * Common: --blog <channel|host|url>, --source api|fixture.
 */
import { rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

import { withDotEnv } from "./env.js"
import { FIXTURE_BLOG, fixtureBlogFetch } from "./fixtures.js"
import type { Exec } from "./media.js"
import { checkBlogUrl, resilientFetch } from "./net.js"
import { Audio2Text, BlogError, ConfirmationNeeded, ExtensionOffError } from "./service.js"
import { fileStore, Installation, memoryStore, SettingsError } from "./state.js"
import { TranscriptStore } from "./store.js"
import { chooseProvider, ConfigError, mockProvider, type SttProvider } from "./stt.js"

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
const envNum = (env: Env, k: string, d: number) => {
  const v = env[k]
  if (!v) return d
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) throw new SettingsError(`${k} must be a positive number`)
  return n
}

export interface Deps {
  provider?: SttProvider
  fetch?: typeof fetch
  exec?: Exec
  installation?: Installation
  now?: () => Date
}

export async function main(argv: string[], rawEnv: Env = process.env, print: Print = console.log, deps: Deps = {}): Promise<number> {
  const a = parseArgs(argv)
  const env = deps.fetch ? rawEnv : withDotEnv(rawEnv, join(HERE, ".env")).env
  const outRoot = env.SEOMEOW_AUDIO2TEXT_OUT ?? join(HERE, "out")
  try {
    const demo = a.cmd === "demo"
    const source = flag(a, "source") ?? (demo ? "fixture" : (env.SEOMEOW_AUDIO2TEXT_SOURCE ?? "api"))
    if (source !== "api" && source !== "fixture") throw new SettingsError("--source: api or fixture")
    if (source === "fixture" && flag(a, "blog")) throw new SettingsError("--source fixture uses the made-up blog demo-blog.seomeow.com; drop --blog")
    const blog = source === "fixture" ? FIXTURE_BLOG : checkBlogUrl(flag(a, "blog") ?? env.SEOMEOW_AUDIO2TEXT_BLOG ?? "https://alexandr-palchikov.seomeow.com")
    const fetchImpl = deps.fetch ?? (source === "fixture" ? fixtureBlogFetch() : resilientFetch())
    const dataDir = demo ? join(outRoot, "demo", ".data") : (env.SEOMEOW_AUDIO2TEXT_DATA ?? join(HERE, ".data"))
    const outDir = demo ? join(outRoot, "demo") : outRoot
    const installation =
      deps.installation ?? (demo ? new Installation(memoryStore(), deps.now) : new Installation(fileStore(env.SEOMEOW_AUDIO2TEXT_STATE ?? join(dataDir, "state.json")), deps.now))
    const store = new TranscriptStore(join(dataDir, "transcripts"))
    // Offline (fixture) recordings have no sound: only the mock engine can take them.
    const provider = () => deps.provider ?? (source === "fixture" ? mockProvider() : chooseProvider(env, { exec: deps.exec }))
    const svc = new Audio2Text({
      blog,
      installation,
      store,
      outDir,
      provider,
      fetch: fetchImpl,
      exec: deps.exec,
      ffprobe: env.SEOMEOW_AUDIO2TEXT_FFPROBE,
      maxBytes: envNum(env, "SEOMEOW_AUDIO2TEXT_MAX_MB", 100) * 1024 * 1024,
      maxMinutesPerRun: envNum(env, "SEOMEOW_AUDIO2TEXT_MAX_MINUTES_PER_RUN", 60),
      downloadTimeoutMs: envNum(env, "SEOMEOW_AUDIO2TEXT_DOWNLOAD_TIMEOUT_S", 900) * 1000,
      now: deps.now,
    })
    const json = (v: unknown) => print(JSON.stringify(v, null, 2))
    const host = svc.host

    switch (a.cmd) {
      case "status": {
        let engine: string
        try {
          const p = provider()
          engine = `${p.id} (${p.model})${p.demo ? " - demo mode: no engine, texts are placeholders and get no JSON-LD" : p.local ? " - local, the recording stays on this machine" : " - remote: recordings go to this provider"}`
        } catch (e) {
          engine = `not usable: ${(e as Error).message}`
        }
        print(`audio2text: ${installation.enabled ? "on" : "off (default)"}`)
        print(`blog: ${blog}`)
        print(`engine: ${engine}`)
        print(`settings: ${JSON.stringify(installation.settings())}`)
        print(`stored transcripts for ${host}: ${store.list(host).length}`)
        if (!installation.enabled) print("next: npm run enable")
        return 0
      }
      case "enable": {
        const had = store.list(host).length
        installation.enable()
        const files = svc.build()
        print(
          had
            ? `audio2text is on with the saved settings; ${had} stored transcript(s) are back in ${svc.siteDir} (no engine call)`
            : `audio2text is on (${files.length ? "output ready" : "no transcripts yet"}). Next: npm run scan, then npm run transcribe -- --limit 10`,
        )
        return 0
      }
      case "disable":
        installation.disable()
        svc.build()
        print("audio2text is off: the output folder is removed, nothing is fetched or transcribed. Settings and stored transcripts are kept.")
        return 0
      case "reset":
        installation.reset()
        rmSync(dataDir, { recursive: true, force: true })
        rmSync(svc.siteDir, { recursive: true, force: true })
        print("state, transcripts and output deleted")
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
      case "scan":
        json(await svc.scan({ limit: num(a, "limit", 30), slugs: a.flags.slug }))
        return 0
      case "transcribe": {
        const report = await svc.transcribe({ limit: num(a, "limit", 30), slugs: a.flags.slug, force: flag(a, "force") === "true", confirm: flag(a, "confirm") === "true" })
        json(report)
        print(`preview: ${join(svc.siteDir, "index.html")}`)
        return report.failed.length && !report.transcribed.length && !report.kept.length ? 1 : 0
      }
      case "build": {
        const files = svc.build()
        print(installation.enabled ? `${files.length} files in ${svc.siteDir}` : "off: no output")
        return 0
      }
      case "hide":
      case "show": {
        if (!a.pos[0]) throw new SettingsError(`usage: ${a.cmd} <slug>`)
        const n = store.setHidden(host, a.pos[0], a.cmd === "hide")
        svc.build()
        print(n ? `${a.pos[0]}: transcript ${a.cmd === "hide" ? "hidden (kept)" : "shown"}` : `${a.pos[0]}: no stored transcript`)
        return n ? 0 : 1
      }
      case "forget":
        store.forget()
        svc.build()
        print(`stored transcripts deleted (${dataDir}/transcripts)`)
        return 0
      case "demo": {
        rmSync(outDir, { recursive: true, force: true })
        installation.enable()
        installation.set("media_kinds", "voice,video_note,video")
        installation.set("transcribe_archive", "true")
        const p = provider()
        print(`demo: ${blog}, engine ${p.id} (${p.model})${p.demo ? " - no engine, placeholder texts" : ""}`)
        const report = await svc.transcribe({ limit: num(a, "posts", 10) })
        writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
        json(report)
        print(`preview: ${join(svc.siteDir, "index.html")}; blocks: ${join(svc.siteDir, "blocks")}; report: ${join(outDir, "report.json")}`)
        return report.transcribed.length + report.kept.length > 0 ? 0 : 1
      }
      default:
        print(`unknown command "${a.cmd}": status, enable, disable, reset, set, unset, scan, transcribe, build, hide, show, forget, demo`)
        return 2
    }
  } catch (e) {
    if (e instanceof ExtensionOffError) {
      print(`${e.message}. Nothing was fetched or transcribed.`)
      return 3
    }
    if (e instanceof ConfirmationNeeded) {
      print(e.message)
      print(JSON.stringify(e.summary, null, 2))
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
