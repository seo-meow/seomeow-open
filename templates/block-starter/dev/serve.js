/**
 * Two local servers, two origins, like on a real blog:
 *   preview  http://localhost:<port>      a real public SeoMeow blog post with your blocks in the slots
 *   blocks   http://127.0.0.1:<port + 1>  the block service (src/app.js) the frames load from
 * Started by dev/server.js, which restarts this process when you save a file.
 */
import { createHash, randomUUID } from "node:crypto"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { createServer } from "node:http"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { demoFixtures } from "../fixtures/demo.js"
import { devFetch } from "./node-transport.js"
import { DEFAULT_LAYOUT, parseLayout, renderPreview } from "./preview.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = join(HERE, "..")
const BOOT = randomUUID()
const MAX_LEADS_SHOWN = 50

/** Hash of the preview code: when it changes, the open page reloads itself. */
function pageId() {
  const h = createHash("sha256")
  for (const f of readdirSync(HERE).sort()) h.update(readFileSync(join(HERE, f)))
  return h.digest("hex").slice(0, 12)
}

/** File store for dev: one JSON line per lead in .data/leads.jsonl (git-ignored). */
export function fileLeadStore(dir) {
  const file = join(dir, ".data", "leads.jsonl")
  return {
    file,
    async add(record) {
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `${JSON.stringify(record)}\n`)
      return "ok"
    },
    list() {
      if (!existsSync(file)) return []
      return readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l)
          } catch {
            return null
          }
        })
        .filter(Boolean)
    },
  }
}

/** Node request -> Web Request. Body only for POST, capped by the app itself. */
export function toWebRequest(req, base) {
  const url = new URL(req.url ?? "/", base)
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x))
    else if (v !== undefined) headers.set(k, v)
  }
  headers.set("x-real-ip", req.socket.remoteAddress ?? "local")
  const init = { method: req.method, headers }
  if (req.method === "POST") Object.assign(init, { body: req, duplex: "half" })
  return new Request(url, init)
}

export async function sendWebResponse(res, response) {
  const headers = {}
  response.headers.forEach((v, k) => {
    headers[k] = v
  })
  res.writeHead(response.status, headers)
  if (response.body) {
    for await (const chunk of response.body) res.write(chunk)
  }
  res.end()
}

const ASSETS = {
  "/__dev/host.js": [join(HERE, "host.js"), "text/javascript; charset=utf-8"],
  "/__dev/frame-contract.js": [join(PKG, "src", "lib", "frame-contract.js"), "text/javascript; charset=utf-8"],
  "/__dev/frame-mode.js": [join(HERE, "frame-mode.js"), "text/javascript; charset=utf-8"],
  "/__dev/preview.css": [join(HERE, "preview.css"), "text/css; charset=utf-8"],
}

/** CSP of the preview page: own scripts and styles only, block frames only from dev origins. */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src https: data:",
  "connect-src 'self'",
  "frame-src http://localhost:* http://127.0.0.1:* https://*.webcontainer.io https://*.webcontainer-api.io",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'self' https://stackblitz.com https://*.stackblitz.com https://*.stackblitz.io https://*.webcontainer.io https://*.webcontainer-api.io",
].join("; ")

function previewHeaders(type) {
  return {
    "content-type": type,
    "content-security-policy": PREVIEW_CSP,
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
  }
}

/**
 * Runs a public API read once more when the first try times out or the network drops: one slow
 * answer should not leave the developer with an error page. Other errors are not retried.
 */
export async function withRetry(fn, retries = 1) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (error) {
      const transient = error?.name === "SafeFetchError" && (error.code === "timeout" || error.code === "network")
      if (!transient || attempt >= retries) throw error
    }
  }
}

/**
 * @param {{ projectDir?: string, port?: number, blockPort?: number, channel?: string, post?: string,
 *           fixtures?: boolean, quiet?: boolean, fetch?: typeof fetch, host?: string }} [options]
 */
export async function startDev(options = {}) {
  const projectDir = options.projectDir ?? PKG
  const port = options.port ?? 4300
  const blockPort = options.blockPort ?? port + 1
  const fixtures = options.fixtures ? demoFixtures() : undefined
  const store = fileLeadStore(projectDir)
  const appModule = await import(pathToFileURL(join(projectDir, "src", "app.js")).href)
  const blocksModule = await import(pathToFileURL(join(projectDir, "src", "blocks", "index.js")).href)
  const { channelOrigin, createApi, DEMO_CHANNEL } = await import(pathToFileURL(join(projectDir, "src", "lib", "seomeow-api.js")).href)
  const blocks = blocksModule.BLOCKS
  const fetchImpl = options.fetch ?? devFetch()
  const cache = new Map()
  const env = { ...process.env }
  const app = appModule.createApp({ blocks, env, dev: true, fixtures, store, fetch: fetchImpl, cache })
  const page = pageId()
  const defaultChannel = options.fixtures ? "demo" : options.channel || DEMO_CHANNEL
  const allowHosts = String(env.SEOMEOW_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean)
  const clients = new Set()

  async function preview(url) {
    const params = url.searchParams
    const channelInput = (params.get("channel") || defaultChannel).trim()
    const lang = params.get("lang") === "en" ? "en" : "ru"
    const theme = params.get("theme") === "dark" || params.get("theme") === "light" ? params.get("theme") : null
    const { layout, warnings } = parseLayout(params, blocks)
    const outline = params.has("layout") ? params.get("outline") === "1" : true
    let origin = ""
    let channel = null
    let posts = []
    let post = null
    let error = null
    try {
      origin = channelOrigin(channelInput, allowHosts)
      // The same allow list as the block service, so a custom domain works in both.
      const api = createApi(origin, { fetch: fetchImpl, fixtures, cache, allowHosts })
      ;({ channel, posts, post } = await withRetry(async () => {
        const [c, p] = await Promise.all([api.channel(), api.posts(20).then((r) => r?.posts ?? [])])
        const slug = params.get("post") || options.post || p[0]?.slug
        return { channel: c, posts: p, post: slug ? await api.post(slug) : null }
      }))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    const query = {}
    for (const [k, v] of params) if (k !== "post") query[k] = v
    return renderPreview({
      channel,
      channelInput,
      origin: origin || "https://seomeow.com",
      posts,
      post,
      postSlug: post?.slug ?? null,
      layout,
      blocks,
      theme,
      lang,
      outline,
      fixtures: Boolean(fixtures),
      warnings,
      error,
      leads: store.list().length,
      hostPort: port,
      blockPort,
      query,
      retryHref: `/${url.search}`,
    })
  }

  const host = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`)
      if (url.pathname === "/") {
        const body = await preview(url)
        res.writeHead(200, previewHeaders("text/html; charset=utf-8"))
        return res.end(body)
      }
      if (ASSETS[url.pathname]) {
        const [file, type] = ASSETS[url.pathname]
        res.writeHead(200, previewHeaders(type))
        return res.end(readFileSync(file))
      }
      if (url.pathname === "/__dev/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" })
        res.write(`event: hello\ndata: ${JSON.stringify({ boot: BOOT, page })}\n\n`)
        clients.add(res)
        const ping = setInterval(() => res.write(": ping\n\n"), 15000)
        req.on("close", () => {
          clearInterval(ping)
          clients.delete(res)
        })
        return
      }
      if (url.pathname === "/__dev/leads") {
        res.writeHead(200, { ...previewHeaders("application/json; charset=utf-8") })
        return res.end(JSON.stringify({ file: ".data/leads.jsonl", leads: store.list().slice(-MAX_LEADS_SHOWN).reverse() }, null, 2))
      }
      if (url.pathname === "/robots.txt") {
        res.writeHead(200, previewHeaders("text/plain; charset=utf-8"))
        return res.end("User-agent: *\nDisallow: /\n")
      }
      res.writeHead(404, previewHeaders("text/plain; charset=utf-8"))
      res.end("not found")
    } catch (error) {
      res.writeHead(500, previewHeaders("text/plain; charset=utf-8"))
      res.end(String(error?.stack ?? error))
    }
  })

  const blockServer = createServer(async (req, res) => {
    try {
      const response = await app.handle(toWebRequest(req, `http://127.0.0.1:${blockPort}`))
      await sendWebResponse(res, response)
    } catch (error) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
      res.end(String(error?.stack ?? error))
    }
  })

  // Loopback only: the preview and the dev leads are not for the local network. StackBlitz
  // (WebContainers) forwards ports itself, so there we listen without a host.
  const bind = options.host ?? (process.versions?.webcontainer ? undefined : "127.0.0.1")
  const listen = (server, p) => new Promise((resolve, reject) => server.once("error", reject).listen(p, bind, resolve))
  await Promise.all([listen(host, port), listen(blockServer, blockPort)])
  if (!options.quiet) {
    const slots = Object.entries(DEFAULT_LAYOUT).filter(([, ids]) => ids.length).map(([s, ids]) => `${s}: ${ids.join(", ")}`).join("; ")
    console.log(`\n  SeoMeow dev preview   http://localhost:${port}/`)
    console.log(`  Block service         http://127.0.0.1:${blockPort}/  (another origin, like on the blog)`)
    console.log(`  Channel               ${defaultChannel}${fixtures ? "  (offline fixtures)" : "  (live public API)"}`)
    console.log(`  Slots                 ${slots}`)
    console.log(`  Edit src/blocks/*.js and save: the frames reload.\n`)
  }
  return {
    port,
    blockPort,
    close: () => Promise.all([new Promise((r) => host.close(r)), new Promise((r) => blockServer.close(r)), ...[...clients].map((c) => c.end())]),
    closeAll: () => {
      host.closeAllConnections?.()
      blockServer.closeAllConnections?.()
    },
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env
  startDev({
    projectDir: env.SEOMEOW_PROJECT_DIR || undefined,
    port: env.SEOMEOW_DEV_PORT ? Number(env.SEOMEOW_DEV_PORT) : undefined,
    channel: env.SEOMEOW_DEV_CHANNEL || undefined,
    post: env.SEOMEOW_DEV_POST || undefined,
    fixtures: env.SEOMEOW_DEV_FIXTURES === "1",
    quiet: env.SEOMEOW_DEV_QUIET === "1",
  }).catch((error) => {
    console.error(error?.code === "EADDRINUSE" ? `Port busy: ${error.message}. Try --port <another>.` : error)
    process.exit(1)
  })
}
