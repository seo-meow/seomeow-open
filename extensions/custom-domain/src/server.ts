/**
 * The domain service for the edge (read-only, bind it to an internal address):
 *
 *   GET /ask?domain=blog.example.com   200 when the domain is live (enabled and passed the DNS check
 *                                      after the last enable), 404 otherwise. Caddy's on_demand_tls
 *                                      `ask` calls it before issuing a certificate.
 *   GET /domains                       the live domains as JSON: [{domain, target, channel}]
 *   GET /edge/caddy | /edge/nginx      the generated config (text)
 *   GET /edge/traefik                  Traefik dynamic config (JSON) for the HTTP provider
 *   GET /healthz                       ok
 *
 * Nothing here changes state: owners change their installation through the CLI (later the
 * dashboard), and re-checks run from `npm run cli -- recheck` or the `--recheck` timer of `serve`.
 */
import { createServer, type Server } from "node:http"

import { normalizeDomain } from "./domain.js"
import { caddyfile, type EdgeOptions, type Mapping, nginxConf, traefikDynamic } from "./edge.js"

export interface ServiceOptions {
  mappings: () => Mapping[]
  edge?: EdgeOptions
  onAsk?: (domain: string, allowed: boolean) => void
}

export function startService(opts: ServiceOptions, port = 8797, host = "127.0.0.1"): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://service.local")
    const send = (status: number, body: string, type = "text/plain; charset=utf-8") => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store" })
      res.end(body)
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, "GET only\n")
    switch (url.pathname) {
      case "/healthz":
        return send(200, "ok\n")
      case "/ask": {
        let domain = ""
        try {
          domain = normalizeDomain(url.searchParams.get("domain") ?? "")
        } catch {
          opts.onAsk?.(url.searchParams.get("domain") ?? "", false)
          return send(400, "not a domain\n")
        }
        const allowed = opts.mappings().some((m) => m.domain === domain)
        opts.onAsk?.(domain, allowed)
        return allowed ? send(200, "ok\n") : send(404, "not a verified SeoMeow custom domain\n")
      }
      case "/domains":
        return send(200, `${JSON.stringify(opts.mappings(), null, 2)}\n`, "application/json")
      case "/edge/caddy":
        return send(200, caddyfile(opts.mappings(), opts.edge))
      case "/edge/nginx":
        return send(200, nginxConf(opts.mappings(), opts.edge))
      case "/edge/traefik":
        return send(200, `${JSON.stringify(traefikDynamic(opts.mappings(), opts.edge), null, 2)}\n`, "application/json")
      default:
        return send(404, "not found\n")
    }
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => resolve(server))
  })
}
