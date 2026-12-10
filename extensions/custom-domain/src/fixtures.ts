/**
 * The offline blog: a made-up channel demo-site.seomeow.com served over plain HTTP on 127.0.0.1, like
 * the real blog and backend behind the edge: it answers only when Host is demo-site.seomeow.com (the
 * backend 404s any other host), sends HSTS with includeSubDomains, and one path redirects to an
 * absolute subdomain URL, so the tests see what the edge has to rewrite.
 */
import { readFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export const FIXTURE_CHANNEL = "demo-site"
export const FIXTURE_HOST = "demo-site.seomeow.com"
export const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "test", "fixtures")

export const FIXTURE_HOME = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Demo Site</title><link rel="canonical" href="https://${FIXTURE_HOST}/"></head><body><h1>Demo Site</h1><a href="/post/1-hello">Hello</a></body></html>\n`

export function startFixtureBlog(port = 0): Promise<{ server: Server; url: string; requests: { host: string; path: string; forwardedHost?: string; customDomain?: string }[] }> {
  const channel = readFileSync(join(FIXTURES_DIR, "api-channel.json"), "utf8")
  const requests: { host: string; path: string; forwardedHost?: string; customDomain?: string }[] = []
  const server = createServer((req, res) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "")
    requests.push({
      host,
      path: req.url ?? "/",
      ...(req.headers["x-forwarded-host"] ? { forwardedHost: String(req.headers["x-forwarded-host"]) } : {}),
      ...(req.headers["x-seomeow-custom-domain"] ? { customDomain: String(req.headers["x-seomeow-custom-domain"]) } : {}),
    })
    const hsts = { "strict-transport-security": "max-age=31536000; includeSubDomains" }
    if (host !== FIXTURE_HOST) {
      res.writeHead(404, { "content-type": "text/plain", ...hsts })
      return void res.end("unknown blog host\n")
    }
    if (req.url === "/api/v1/channel") {
      res.writeHead(200, { "content-type": "application/json", ...hsts })
      return void res.end(channel)
    }
    if (req.url === "/old") {
      res.writeHead(308, { location: `https://${FIXTURE_HOST}/post/1-hello`, ...hsts })
      return void res.end()
    }
    if (req.url === "/" || req.url === "/post/1-hello") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...hsts })
      return void res.end(FIXTURE_HOME)
    }
    res.writeHead(404, { "content-type": "text/plain", ...hsts })
    res.end("not found\n")
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      const a = server.address()
      resolve({ server, url: `http://127.0.0.1:${typeof a === "object" && a ? a.port : port}`, requests })
    })
  })
}
