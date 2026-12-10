import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { GetWithBody } from "../src/index.js"

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures")

export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as T
}

const NOT_FOUND_POST = { type: "about:blank", title: "Post not found", status: 404 }

/** Answers like the public API, from fixtures. Records every requested URL. */
export function mockApi() {
  const calls: string[] = []
  const searches: { url: string; body: unknown }[] = []

  const route = (url: URL): { status: number; body: unknown } => {
    const path = url.pathname.replace(/^\/api\/v1/, "")
    if (!url.hostname.endsWith(".seomeow.com")) return { status: 404, body: { title: "Channel not found", status: 404 } }
    if (path === "/channel") return { status: 200, body: fixture("channel") }
    if (path === "/posts" || path === "/posts/featured" || path.startsWith("/posts/by-tag/")) {
      return { status: 200, body: fixture("posts") }
    }
    if (path === "/tags") return { status: 200, body: fixture("tags") }
    const resources = path.match(/^\/posts\/([^/]+)\/resources$/)
    if (resources) return { status: 200, body: fixture("resources") }
    const post = path.match(/^\/posts\/([^/]+)$/)
    if (post) {
      return decodeURIComponent(post[1] ?? "") === "42-kak-my-zapustili-blog"
        ? { status: 200, body: fixture("post") }
        : { status: 404, body: NOT_FOUND_POST }
    }
    return { status: 404, body: { title: "Not Found", status: 404 } }
  }

  const fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
    calls.push(url.href)
    const { status, body } = route(url)
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  }) as typeof globalThis.fetch

  const getWithBody: GetWithBody = async (url, body) => {
    searches.push({ url, body: JSON.parse(body) })
    return { status: 200, body: JSON.stringify(fixture("search")) }
  }

  return { fetch, getWithBody, calls, searches }
}
