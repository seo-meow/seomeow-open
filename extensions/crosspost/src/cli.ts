import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { PostDetails } from "@seomeow/sdk"
import { fromApi, PLATFORM_IDS, type Platform } from "./format.js"
import { crosspost, planOptions, preflight, readPosts, reconcile, type Targets } from "./service.js"
import type { Env } from "./adapters.js"
export function fixture() {
  const saved = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../demo/post.json"), "utf8")) as { post: PostDetails; blog: string }
  return fromApi(saved.post, saved.blog)
}
export async function main(argv: string[], env: Env = process.env, print: (s: string) => void = console.log): Promise<number> {
  try {
    const command = argv[0] ?? "demo"
    if (!["demo", "sync", "watch", "reconcile"].includes(command)) throw new Error("Use demo, sync, watch or reconcile")
    const flags = new Map<string, string>()
    let publish = false
    for (let i = 1; i < argv.length; i++) {
      const flag = argv[i]!
      if (flag === "--publish") { publish = true; continue }
      if (flag === "--retry") { flags.set(flag, "1"); continue }
      if (!["--blog", "--after", "--targets", "--state", "--interval", "--plan", "--at", "--key", "--sent", "--cid"].includes(flag) || !argv[i + 1] || argv[i + 1]!.startsWith("--")) throw new Error(`Unknown or incomplete option: ${flag}`)
      flags.set(flag, argv[++i]!)
    }
    if (command === "demo" && publish) throw new Error("Demo never publishes")
    if (command === "reconcile") {
      const key = flags.get("--key")
      const action = flags.get("--sent") ? { sent: flags.get("--sent")!, cid: flags.get("--cid") } : flags.has("--retry") ? { retry: true as const } : undefined
      print(JSON.stringify({ pending: reconcile(flags.get("--state"), key, action) }, null, 2))
      return 0
    }
    const targets = (flags.get("--targets")?.split(",") ?? PLATFORM_IDS) as Platform[]
    if (targets.some(p => !PLATFORM_IDS.includes(p)) || new Set(targets).size !== targets.length) throw new Error("Invalid --targets")
    if (publish) preflight(targets, env)
    const blog = flags.get("--blog")
    const after = flags.get("--after")
    if (command !== "demo" && (!blog || !after)) throw new Error("Set --blog and --after explicitly; the archive is never sent by default")
    const interval = Number(flags.get("--interval") ?? 60)
    if (!Number.isInteger(interval) || interval < 60) throw new Error("--interval must be at least 60 seconds")
    // --plan: per platform time, variant and edited text; --at: one time for every target without its own.
    const planFile = flags.get("--plan") ? JSON.parse(readFileSync(flags.get("--plan")!, "utf8")) as unknown : {}
    const optionsFor = (post: Parameters<typeof planOptions>[1]): Targets => {
      const own = planOptions(planFile, post)
      const at = flags.get("--at")
      return at ? Object.fromEntries(targets.map(p => [p, { at, ...own[p] }])) : own
    }
    do {
      const posts = command === "demo" ? [fixture()] : await readPosts(blog!, after!)
      for (const post of posts) {
        const result = await crosspost(post, targets, { publish, env, stateDir: flags.get("--state"), options: optionsFor(post) })
        print(JSON.stringify({ original: post.url, publish, result }, null, 2))
      }
      if (command !== "watch") break
      await new Promise(resolve => setTimeout(resolve, interval * 1000))
    } while (true)
    return 0
  } catch (e) {
    // Fetch/SDK messages may contain URL or provider text; print only known local errors.
    const message = (e as Error).message
    print(`crosspost: ${/fetch|https?:|network/i.test(message) ? "Request failed; check source availability and the local journal" : message}`)
    return 1
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2))
