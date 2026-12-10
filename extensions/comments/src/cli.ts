/**
 * Command line of the comments extension. Run from extensions/comments:
 *
 *   npm run status                         on/off, settings, source
 *   npm run enable | npm run disable       turn on / off (settings and decisions are kept)
 *   npm run cli -- set show_names full     change a setting (see settings.ts)
 *   npm run cli -- hide 205 803            hide comment 803 of post 205 from the site
 *   npm run cli -- unhide 205 803 | approve 205 803 | reset
 *   npm run cli -- post <slug> [--blog B]  one post: JSON with the view, HTML and JSON-LD
 *   npm run demo -- [--blog B] [--posts 5] [--out out]   index.html, comments.json, jsonld.json
 *   npm run serve -- [--blog B] [--port 8787]            HTTP service on 127.0.0.1
 *
 * Environment: see .env.example (no key needed).
 *
 * Offline: `--source fixture` (or SEOMEOW_COMMENTS_SOURCE=fixture) runs the whole flow with no network:
 * the blog's public API is answered from test/fixtures/api-*.json (the made-up blog
 * demo-channel.seomeow.com, posts 10, 11, 12) and the discussions from test/fixtures/*.html.
 * `--blog` cannot be combined with it: the fixtures describe only that one blog.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

import { demoPage, CommentsService, ExtensionOffError, startServer } from "./service.js"
import { cachedSource, FIXTURE_BLOG, FIXTURES_DIR, fixtureBlogFetch, sourceFromEnv } from "./sources.js"
import { fileStore, Installation } from "./state.js"

const DEFAULT_BLOG = "https://alexandr-palchikov.seomeow.com"

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, out: (s: string) => void = console.log): Promise<number> {
  const args = [...argv]
  const sourceFlag = flag(args, "source")
  const blogFlag = flag(args, "blog")
  const offline = (sourceFlag ?? env.SEOMEOW_COMMENTS_SOURCE) === "fixture"
  const blog = offline ? FIXTURE_BLOG : (blogFlag ?? env.SEOMEOW_COMMENTS_BLOG ?? DEFAULT_BLOG)
  const posts = Number(flag(args, "posts") ?? 5)
  const outDir = resolve(flag(args, "out") ?? "out")
  const port = Number(flag(args, "port") ?? env.SEOMEOW_COMMENTS_PORT ?? 8787)
  const sourceEnv = { ...env, ...(sourceFlag ? { SEOMEOW_COMMENTS_SOURCE: sourceFlag } : {}) }
  const installation = new Installation(fileStore(resolve(env.SEOMEOW_COMMENTS_STATE ?? ".data/state.json")))
  const [command = "status", ...rest] = args

  const makeService = () =>
    new CommentsService({
      blog,
      installation,
      ...(offline ? { fetch: fixtureBlogFetch(env.SEOMEOW_COMMENTS_FIXTURES ?? FIXTURES_DIR, FIXTURE_BLOG) } : {}),
      source: cachedSource(sourceFromEnv(sourceEnv), Number(env.SEOMEOW_COMMENTS_CACHE_SECONDS ?? 300) * 1000),
      // The demo is a static folder: photos go to out/avatars/ next to index.html.
      publicUrl: command === "demo" ? "." : (env.SEOMEOW_COMMENTS_PUBLIC_URL ?? ""),
    })
  const ids = () => {
    const [post, comment] = rest.map(Number)
    if (!Number.isInteger(post) || !Number.isInteger(comment)) throw new Error(`usage: ${command} <postId> <commentId>`)
    return [post!, comment!] as const
  }

  try {
    if (offline && blogFlag) {
      throw new Error(`--source fixture runs offline on the bundled demo blog (${FIXTURE_BLOG}, posts 10, 11, 12); drop --blog ${blogFlag} or the fixture source`)
    }
    switch (command) {
      case "status": {
        const s = installation.state()
        out(JSON.stringify({ enabled: s.enabled, settings: installation.settings(), hidden: s.hidden, approved: s.approved, source: sourceEnv.SEOMEOW_COMMENTS_SOURCE ?? "telegram-embed", blog, offline }, null, 2))
        return 0
      }
      case "enable":
        installation.enable()
        out("comments: on (settings kept from before)")
        return 0
      case "disable":
        installation.disable()
        out("comments: off. Nothing is fetched or rendered; settings and hidden comments are kept.")
        return 0
      case "reset":
        installation.reset()
        out("comments: data deleted, off, defaults restored")
        return 0
      case "set": {
        const [key, value] = rest
        if (!key || value === undefined) throw new Error("usage: set <key> <value>")
        installation.set(key, value)
        out(`comments: ${key} = ${JSON.stringify(installation.settings()[key as keyof ReturnType<typeof installation.settings>])}`)
        return 0
      }
      case "hide":
        installation.hide(...ids())
        out(`comments: ${rest.join(":")} hidden from the site`)
        return 0
      case "unhide":
        installation.unhide(...ids())
        out(`comments: ${rest.join(":")} shown again`)
        return 0
      case "approve":
        installation.approve(...ids())
        out(`comments: ${rest.join(":")} approved`)
        return 0
      case "post": {
        const slug = rest[0]
        if (!slug) throw new Error("usage: post <slug>")
        const r = await makeService().forPost(slug)
        out(JSON.stringify({ slug: r.slug, postId: r.postId, postUrl: r.postUrl, view: r.view, html: r.html, jsonLd: r.jsonLd }, null, 2))
        return 0
      }
      case "demo": {
        const service = makeService()
        const { channel, posts: list } = await service.latest(posts)
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, "index.html"), demoPage(channel, list, { widget: true, source: service.source.name }))
        mkdirSync(join(outDir, "avatars"), { recursive: true })
        for (const [name, photo] of service.avatars.entries()) writeFileSync(join(outDir, "avatars", name), photo.body)
        writeFileSync(join(outDir, "comments.json"), `${JSON.stringify(list.map((p) => ("error" in p ? p : { slug: p.slug, postId: p.postId, postUrl: p.postUrl, view: p.view })), null, 2)}\n`)
        writeFileSync(join(outDir, "jsonld.json"), `${JSON.stringify(list.flatMap((p) => ("error" in p ? [] : [p.jsonLd])), null, 2)}\n`)
        for (const p of list) {
          out("error" in p ? `${p.slug}: error ${p.error}` : `${p.slug}: ${p.view.status}, shown ${p.view.comments.length}, more ${p.view.more}, hidden ${p.view.hidden.length}`)
        }
        out(`written: ${join(outDir, "index.html")}, comments.json, jsonld.json`)
        return 0
      }
      case "serve": {
        const service = makeService()
        await startServer(service, installation, port)
        out(`comments service on http://127.0.0.1:${port}/ (blog ${blog}, source ${service.source.name}, ${installation.isEnabled() ? "on" : "OFF: every route answers extension-off until `npm run enable`"})`)
        return await new Promise<number>(() => {})
      }
      default:
        out(`unknown command: ${command}`)
        return 2
    }
  } catch (e) {
    if (e instanceof ExtensionOffError) {
      out(`comments: ${e.message}`)
      return 3
    }
    out(`comments: ${(e as Error).message}`)
    return 1
  }
}

const isEntry = process.argv[1] && resolve(process.argv[1]).endsWith(join("extensions", "comments", "src", "cli.ts"))
if (isEntry) {
  void main(process.argv.slice(2)).then((code) => {
    if (code !== 0) process.exitCode = code
  })
}
