/**
 * Offline mode: the public API of a made-up blog (demo-site.seomeow.com) answered from JSON files,
 * so the whole flow runs with no network. Version 1 has posts 10, 11, 12. Version 2 (test/fixtures/v2)
 * is the same blog a day later: post 11 edited, post 12 touched without changes, post 10 removed,
 * post 13 new.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export const FIXTURE_BLOG = "https://demo-site.seomeow.com"
export const FIXTURES_DIR = join(import.meta.dirname, "..", "test", "fixtures")

export function fixtureBlogFetch(dir: string = FIXTURES_DIR, version: 1 | 2 = 1, calls?: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
    calls?.push(url.toString())
    if (url.host !== new URL(FIXTURE_BLOG).host) throw new Error(`offline mode: unexpected request to ${url.host}`)
    const pick = (name: string) => {
      const v2 = join(dir, "v2", name)
      if (version === 2 && existsSync(v2)) return v2
      if (version === 2 && name.startsWith("api-post-")) return null
      const v1 = join(dir, name)
      return existsSync(v1) ? v1 : null
    }
    let file: string | null = null
    if (url.pathname === "/api/v1/channel") file = pick("api-channel.json")
    else if (url.pathname === "/api/v1/posts") file = pick("api-posts.json")
    else {
      const m = /^\/api\/v1\/posts\/(\d+)-[^/]+$/.exec(url.pathname)
      if (m) file = pick(`api-post-${m[1]}.json`)
    }
    if (!file) return new Response(JSON.stringify({ title: "Not Found", status: 404 }), { status: 404, headers: { "content-type": "application/json" } })
    let body = readFileSync(file, "utf8")
    const size = Number(url.searchParams.get("size") ?? 0)
    if (url.pathname === "/api/v1/posts" && size > 0) {
      const page = JSON.parse(body) as { posts: unknown[] }
      body = JSON.stringify({ ...page, posts: page.posts.slice(0, size) })
    }
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } })
  }) as typeof fetch
}
