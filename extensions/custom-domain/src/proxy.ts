/**
 * A small reverse proxy that serves a blog on its custom domain, for a local run and for a
 * self-hosted edge without Caddy, nginx or Traefik. It does what the generated edge configs do
 * (src/edge.ts): only live (verified, enabled) domains, Host rewritten to <channel>.seomeow.com,
 * X-Forwarded-Host and X-SeoMeow-Custom-Domain with the original host, Location rewritten back to
 * the domain, HSTS without includeSubDomains, /dashboard sent to the subdomain. An unknown host gets
 * 421. It speaks plain HTTP: TLS belongs to the edge in front of it.
 *
 * Upstream: https://<channel>.seomeow.com over each of its addresses in turn (on 2026-12-01 one of
 * the two did not answer from some networks), or a fixed `upstream` URL (tests, an internal edge).
 */
import { lookup } from "node:dns/promises"
import { createServer, type IncomingMessage, request as httpRequest, type Server, type ServerResponse } from "node:http"
import { request as httpsRequest } from "node:https"

import { DASHBOARD_PREFIX, HSTS, type Mapping } from "./edge.js"

export interface ProxyOptions {
  /** Called per request, so turning an installation off takes effect at once. */
  mappings: () => Mapping[]
  upstream?: string
  timeoutMs?: number
  lookupAll?: (host: string) => Promise<{ address: string; family: number }[]>
  onRequest?: (entry: { host: string; path: string; status: number; target?: string }) => void
}

export const HANDSHAKE_MS = 4000

const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer", "host"])

export function hostOnly(header: string | undefined): string {
  return (header ?? "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "")
}

/**
 * A redirect from the blog's own host back to the custom domain: `http(s)://<target>` followed by
 * the end or a `/`. Compared as text, not as a regex built from `target`, so no character of the
 * host can act as a pattern.
 */
export function rewriteLocation(location: string, target: string, domain: string): string {
  const scheme = /^https?:\/\//i.exec(location)?.[0]
  if (!scheme) return location
  const rest = location.slice(scheme.length)
  if (rest.slice(0, target.length).toLowerCase() !== target.toLowerCase()) return location
  const after = rest.slice(target.length)
  return after === "" || after.startsWith("/") ? `https://${domain}${after}` : location
}

export function startProxy(opts: ProxyOptions, port = 8088, host = "127.0.0.1"): Promise<Server> {
  const good = new Map<string, string>()
  const server = createServer((req, res) => void handle(req, res).catch((e) => fail(res, 502, `upstream error: ${(e as Error).message}`)))

  function fail(res: ServerResponse, status: number, text: string) {
    if (res.headersSent) return void res.destroy()
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
    res.end(`${text}\n`)
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const domain = hostOnly(req.headers.host)
    const path = req.url ?? "/"
    const m = opts.mappings().find((x) => x.domain === domain)
    if (!m) {
      opts.onRequest?.({ host: domain, path, status: 421 })
      return fail(res, 421, "This domain is not connected to a SeoMeow blog")
    }
    if (path === DASHBOARD_PREFIX || path.startsWith(`${DASHBOARD_PREFIX}/`) || path.startsWith(`${DASHBOARD_PREFIX}?`)) {
      opts.onRequest?.({ host: domain, path, status: 302, target: m.target })
      res.writeHead(302, { location: `https://${m.target}${path}`, "cache-control": "no-store" })
      return void res.end()
    }
    const headers: Record<string, string | string[]> = {}
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP.has(k)) headers[k] = v
    headers.host = m.target
    headers["x-forwarded-host"] = domain
    headers["x-seomeow-custom-domain"] = domain
    headers["x-forwarded-proto"] = "https"
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req)
    const upstream = await forward(m, req.method ?? "GET", path, headers, body)
    const out: Record<string, string | string[]> = {}
    for (const [k, v] of Object.entries(upstream.headers)) if (v !== undefined && !HOP.has(k)) out[k] = v as string | string[]
    if (typeof out.location === "string") out.location = rewriteLocation(out.location, m.target, domain)
    out["strict-transport-security"] = HSTS
    out["x-seomeow-custom-domain"] = domain
    opts.onRequest?.({ host: domain, path, status: upstream.statusCode ?? 502, target: m.target })
    res.writeHead(upstream.statusCode ?? 502, out)
    upstream.pipe(res)
  }

  async function forward(m: Mapping, method: string, path: string, headers: Record<string, string | string[]>, body?: Buffer): Promise<IncomingMessage> {
    const timeout = opts.timeoutMs ?? 30_000
    if (opts.upstream) {
      const u = new URL(opts.upstream)
      return send(u.protocol === "https:", { host: u.hostname, port: u.port || undefined, servername: u.hostname }, method, path, headers, timeout, body)
    }
    const addresses = (await (opts.lookupAll ?? ((h: string) => lookup(h, { all: true })))(m.target)).map((a) => a.address)
    const known = good.get(m.target)
    const order = known ? [known, ...addresses.filter((a) => a !== known)] : addresses
    let last: unknown
    for (const address of order) {
      try {
        const res = await send(true, { host: address, servername: m.target }, method, path, headers, timeout, body)
        good.set(m.target, address)
        return res
      } catch (e) {
        last = e
        if (good.get(m.target) === address) good.delete(m.target)
      }
    }
    throw last ?? new Error(`no address for ${m.target}`)
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => resolve(server))
  })
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (c: Buffer) => {
      size += c.length
      if (size > 10 * 1024 * 1024) req.destroy(new Error("body too large"))
      else chunks.push(c)
    })
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })
}

function send(
  tls: boolean,
  target: { host: string; port?: string; servername: string },
  method: string,
  path: string,
  headers: Record<string, string | string[]>,
  timeout: number,
  body?: Buffer,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const options = { host: target.host, port: target.port ? Number(target.port) : undefined, method, path, headers }
    const req = tls ? httpsRequest({ ...options, servername: target.servername }, done) : httpRequest(options, done)
    // An address can accept TCP and then never finish TLS (seen on 2026-12-01), so the handshake has
    // its own short limit, and the whole wait for the response headers a longer one.
    const handshake = setTimeout(() => req.destroy(new Error(`no ${tls ? "TLS handshake" : "connection"} with ${target.host} in ${HANDSHAKE_MS} ms`)), HANDSHAKE_MS)
    const total = setTimeout(() => req.destroy(new Error(`no response from ${target.host} in ${timeout} ms`)), timeout)
    req.on("socket", (socket) => socket.once(tls ? "secureConnect" : "connect", () => clearTimeout(handshake)))
    function done(res: IncomingMessage) {
      clearTimeout(handshake)
      clearTimeout(total)
      resolve(res)
    }
    req.on("error", (e) => {
      clearTimeout(handshake)
      clearTimeout(total)
      reject(e)
    })
    req.end(body)
  })
}
