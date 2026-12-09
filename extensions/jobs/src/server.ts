/** A local static server for the generated site (127.0.0.1 only), so /<lang>/post/<slug>/ opens in a browser. */
import { existsSync, readFileSync, statSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { extname, join, normalize, sep } from "node:path"

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
}

export function startServer(dir: string, port = 8790, host = "127.0.0.1"): Promise<Server> {
  const root = normalize(dir)
  const server = createServer((req, res) => {
    let path: string
    try {
      path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)
    } catch {
      res.writeHead(400).end("bad path")
      return
    }
    const file = normalize(join(root, path))
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(404).end("not found")
      return
    }
    const target = existsSync(file) && statSync(file).isDirectory() ? join(file, "index.html") : file
    if (!existsSync(target) || !statSync(target).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found")
      return
    }
    res.writeHead(200, { "content-type": TYPES[extname(target)] ?? "application/octet-stream", "x-content-type-options": "nosniff" })
    res.end(readFileSync(target))
  })
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)))
}
