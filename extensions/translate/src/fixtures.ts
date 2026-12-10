/**
 * Offline mode: the public API of a made-up blog (demo-blog.seomeow.com) answered from
 * test/fixtures, so the whole flow runs with no network. Posts 30 and 31 are full posts with links,
 * code, a mention and glossary terms; post 32 is a two-word note (too thin to translate).
 * `overrides` replaces a post body by slug number (tests use it to simulate an edit).
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export const FIXTURE_BLOG = "https://demo-blog.seomeow.com"
export const FIXTURES_DIR = join(import.meta.dirname, "..", "test", "fixtures")

export function fixtureBlogFetch(opts: { calls?: string[]; overrides?: Record<string, unknown>; fail?: Record<string, number> } = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
    opts.calls?.push(url.toString())
    if (url.host !== new URL(FIXTURE_BLOG).host) throw new Error(`offline mode: unexpected request to ${url.host}`)
    const json = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } })
    const failStatus = opts.fail?.[url.pathname]
    if (failStatus) return json(JSON.stringify({ title: "Error", status: failStatus }), failStatus)
    let file: string | null = null
    if (url.pathname === "/api/v1/channel") file = "api-channel.json"
    else if (url.pathname === "/api/v1/posts") file = "api-posts.json"
    else {
      const m = /^\/api\/v1\/posts\/(\d+)-[^/]+$/.exec(url.pathname)
      if (m) {
        if (opts.overrides?.[m[1]!]) return json(JSON.stringify(opts.overrides[m[1]!]))
        file = `api-post-${m[1]}.json`
      }
    }
    if (!file || !existsSync(join(FIXTURES_DIR, file))) return json(JSON.stringify({ title: "Not Found", status: 404 }), 404)
    return json(readFileSync(join(FIXTURES_DIR, file), "utf8"))
  }) as typeof fetch
}

export function fixturePost(n: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, `api-post-${n}.json`), "utf8")) as Record<string, unknown>
}
