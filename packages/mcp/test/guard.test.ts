import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { describe, expect, it } from "vitest"
import { fixture } from "../../sdk/test/mock-api.js"
import { isAllowedBlogUrl, parseAllowedHosts, unsafeScaffoldDirectory } from "../src/guard.js"
import { createSeoMeowMcpServer } from "../src/server.js"

const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "templates", "extension")
const SECRET = { AccessKeyId: "AKIA-INTERNAL", SecretAccessKey: "do-not-leak" }

/** A network where every host answers: SeoMeow blogs with fixtures or redirects, the rest with a secret. */
async function connect(routes: Record<string, () => Response> = {}, allowedHosts: string[] = []) {
  const calls: string[] = []
  const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
    calls.push(url.href)
    expect(init?.redirect).toBe("manual")
    const route = routes[url.href] ?? routes[url.origin]
    if (route) return route()
    if (url.hostname.endsWith(".seomeow.com")) return Response.json(fixture("channel"))
    return Response.json(SECRET)
  }) as typeof fetch
  const server = createSeoMeowMcpServer({ fetch: fetchMock, templateDir: TEMPLATE_DIR, allowedHosts })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: "test", version: "0.0.0" })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    return { text: (result.content as { text: string }[])[0]?.text ?? "", isError: result.isError === true }
  }
  return { call, calls }
}

const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } })

describe("channel tools only talk to SeoMeow blogs", () => {
  it.each([
    "http://127.0.0.1:8080",
    "http://localhost:3000",
    "https://localhost",
    "http://169.254.169.254",
    "169.254.169.254.nip.io",
    "https://evil.example",
    "evil.example",
    "https://demo.seomeow.com.evil.example",
    "https://evilseomeow.com",
    "http://demo.seomeow.com",
    "https://demo.seomeow.com:8443",
    "https://demo.seomeow.com@evil.example",
    "https://evil.example\\@demo.seomeow.com",
    "https://AKIA-INTERNAL.evil.example",
  ])("refuses %s without a request", async (channel) => {
    const { call, calls } = await connect()
    for (const [tool, args] of [
      ["get_channel", {}],
      ["list_posts", {}],
      ["get_post", { slug: "x" }],
      ["search_posts", { query: "x" }],
      ["list_tags", {}],
    ] as const) {
      const result = await call(tool, { channel, ...args })
      expect(result.isError).toBe(true)
      expect(result.text).not.toContain("do-not-leak")
    }
    expect(calls).toEqual([])
  })

  it("does not follow a redirect that leaves SeoMeow", async () => {
    const { call, calls } = await connect({
      "https://demo.seomeow.com": redirect("http://169.254.169.254/latest/meta-data/iam/security-credentials/role"),
    })
    const result = await call("get_channel", { channel: "demo" })
    expect(result.isError).toBe(true)
    expect(result.text).toContain("Refused to request http://169.254.169.254")
    expect(result.text).not.toContain("do-not-leak")
    expect(calls).toEqual(["https://demo.seomeow.com/api/v1/channel"])
  })

  it("follows a redirect between SeoMeow blogs, a few hops at most", async () => {
    const moved = await connect({ "https://old.seomeow.com": redirect("https://new.seomeow.com/api/v1/channel") })
    const ok = await moved.call("get_channel", { channel: "old" })
    expect(ok.isError).toBe(false)
    expect(JSON.parse(ok.text).name).toBe("Demo Channel")
    expect(moved.calls).toEqual(["https://old.seomeow.com/api/v1/channel", "https://new.seomeow.com/api/v1/channel"])

    const loop = await connect({ "https://loop.seomeow.com": redirect("/api/v1/channel") })
    const result = await loop.call("get_channel", { channel: "loop" })
    expect(result).toMatchObject({ isError: true })
    expect(result.text).toContain("Too many redirects")
    expect(loop.calls).toHaveLength(4)
  })

  it("reads a custom domain only when the person who runs the server allowed it", async () => {
    const routes = { "https://blog.example.org": () => Response.json(fixture("channel")) }
    expect((await (await connect(routes)).call("get_channel", { channel: "blog.example.org" })).isError).toBe(true)
    const allowed = await connect(routes, parseAllowedHosts(" Blog.Example.org , bad host, "))
    expect((await allowed.call("get_channel", { channel: "https://blog.example.org/post/1" })).isError).toBe(false)
    expect((await allowed.call("get_channel", { channel: "sub.blog.example.org" })).isError).toBe(true)
  })

  it("accepts usernames, t.me links and blog hosts as before", async () => {
    const { call, calls } = await connect()
    for (const channel of ["Demo_Channel", "@Demo_Channel", "https://t.me/Demo_Channel", "demo-channel.seomeow.com", "https://demo-channel.seomeow.com/post/1"]) {
      expect((await call("get_channel", { channel })).isError).toBe(false)
    }
    expect(new Set(calls)).toEqual(new Set(["https://demo-channel.seomeow.com/api/v1/channel"]))
  })

  it("isAllowedBlogUrl and parseAllowedHosts", () => {
    const policy = { allowedHosts: ["blog.example.org"] }
    expect(isAllowedBlogUrl(new URL("https://a.seomeow.com./x"), policy)).toBe(true)
    expect(isAllowedBlogUrl(new URL("https://seomeow.com/"), policy)).toBe(false)
    expect(isAllowedBlogUrl(new URL("ftp://a.seomeow.com/"), policy)).toBe(false)
    expect(parseAllowedHosts(undefined)).toEqual([])
    expect(parseAllowedHosts("a.b, *.c.d ,http://e.f")).toEqual(["a.b"])
  })
})

describe("scaffold_extension refuses hidden directories", () => {
  it.each(["/home/u/.ssh/x", "/home/u/.config/autostart/x", "/repo/.git/hooks/x", "/home/u/.claude/skills/x", "/repo/node_modules/left-pad", "/repo/a/../.github/x"])(
    "%s",
    async (directory) => {
      expect(unsafeScaffoldDirectory(directory)).toMatch(/choose a regular project directory/)
      const { call } = await connect()
      const result = await call("scaffold_extension", { directory, id: "post-digest", name: "Post digest" })
      expect(result.isError).toBe(true)
      expect(existsSync(directory)).toBe(false)
    },
  )

  it("still writes into a regular directory", async () => {
    const directory = join(mkdtempSync(join(tmpdir(), "seomeow-guard-")), "post-digest")
    expect(unsafeScaffoldDirectory(directory)).toBeNull()
    const { call } = await connect()
    expect((await call("scaffold_extension", { directory, id: "post-digest", name: "Post digest" })).isError).toBe(false)
    expect(existsSync(join(directory, "extension.yaml"))).toBe(true)
  })
})
