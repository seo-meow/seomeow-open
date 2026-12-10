import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer as createHttpsServer } from "node:https"
import { request as httpRequest, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { parse as parseYaml } from "yaml"

import { main } from "../src/cli.js"
import { checkDns, type DnsResolver, isCloudflareAddress, systemResolver, TXT_PREFIX, TXT_VALUE_PREFIX } from "../src/dns.js"
import { answer, startDnsStub } from "../src/dnsstub.js"
import { channelHost, DomainError, looksLikeApex, normalizeDomain } from "../src/domain.js"
import { caddyfile, liveMappings, nginxConf, traefikDynamic } from "../src/edge.js"
import { FIXTURE_CHANNEL, FIXTURE_HOST, startFixtureBlog } from "../src/fixtures.js"
import { probeDomain } from "../src/probe.js"
import { rewriteLocation, startProxy } from "../src/proxy.js"
import { startService } from "../src/server.js"
import { CustomDomain, ExtensionOffError, NoDomainError } from "../src/service.js"
import { ConflictError, memoryStore, Registry, statusOf } from "../src/state.js"

const TARGET = "my-shop.seomeow.com"
// The blog edge in tests: addresses from the documentation ranges (RFC 5737), not real servers.
const EDGE = ["203.0.113.10", "198.51.100.20"]

/** A resolver over a plain object: name -> records. Unknown names answer ENOTFOUND like node:dns. */
function fakeDns(zone: Record<string, { cname?: string[]; a?: string[]; aaaa?: string[]; txt?: string[][]; fail?: string }>): DnsResolver {
  const get = <K extends "cname" | "a" | "aaaa" | "txt">(name: string, key: K) => {
    const z = zone[name]
    if (z?.fail) return Promise.reject(Object.assign(new Error(z.fail), { code: z.fail }))
    const v = z?.[key]
    return v && v.length ? Promise.resolve(v as NonNullable<(typeof z)[K]>) : Promise.reject(Object.assign(new Error("not found"), { code: z ? "ENODATA" : "ENOTFOUND" }))
  }
  return {
    resolveCname: (n) => get(n, "cname") as Promise<string[]>,
    resolve4: (n) => (zone[n]?.cname && !zone[n]?.a ? get(zone[n]!.cname![0]!, "a") : get(n, "a")) as Promise<string[]>,
    resolve6: (n) => get(n, "aaaa") as Promise<string[]>,
    resolveTxt: (n) => get(n, "txt") as Promise<string[][]>,
  }
}

function http(url: string, host: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const req = httpRequest({ host: u.hostname, port: u.port, path: `${u.pathname}${u.search}`, headers: { host } }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (c: Buffer) => chunks.push(c))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }))
    })
    req.on("error", reject)
    req.end()
  })
}
const closeServer = (s: Server) => new Promise<void>((r) => s.close(() => r()))
const port = (s: Server) => (s.address() as AddressInfo).port

describe("domain names", () => {
  it("normalizes case, a trailing dot and IDNA", () => {
    expect(normalizeDomain(" Blog.Example.COM. ")).toBe("blog.example.com")
    expect(normalizeDomain("блог.пример.рф")).toBe("xn--90aexm.xn--e1afmkfd.xn--p1ai")
  })

  it.each([
    ["https://blog.example.com", "no scheme"],
    ["blog.example.com/path", "without a path"],
    ["blog.example.com:8443", "no port"],
    ["192.0.2.10", "IP address"],
    ["[2001:db8::1]", "no port"],
    ["localhost", "two labels"],
    ["intranet", "two labels"],
    ["-bad.example.com", "not a valid label"],
    ["my-shop.seomeow.com", "SeoMeow address"],
    ["seomeow.com", "SeoMeow address"],
    ["a.localhost", "localhost"],
    ["", "expected a host name"],
    ["example.123", "not a valid host name"],
  ])("refuses %s (%s)", (input, reason) => {
    expect(() => normalizeDomain(input)).toThrow(DomainError)
    expect(() => normalizeDomain(input)).toThrow(reason)
  })

  it("maps a channel to its blog host and recognises an apex", () => {
    expect(channelHost("Alexandr_Palchikov")).toBe("alexandr-palchikov.seomeow.com")
    expect(channelHost("https://alexandr-palchikov.seomeow.com")).toBe("alexandr-palchikov.seomeow.com")
    expect(channelHost("@my_shop")).toBe(TARGET)
    expect(looksLikeApex("example.com")).toBe(true)
    expect(looksLikeApex("blog.example.com")).toBe(false)
  })

  it("the manifest setting is the same `domain`, a required hostname, and its example passes", () => {
    const manifest = parseYaml(readFileSync(join(__dirname, "../../../registry/extensions/custom-domain/extension.yaml"), "utf8")) as {
      status: string
      settings: { required: string[]; properties: Record<string, { format?: string; examples?: string[] }> }
    }
    expect(Object.keys(manifest.settings.properties)).toEqual(["domain"])
    expect(manifest.settings.required).toEqual(["domain"])
    expect(manifest.settings.properties.domain!.format).toBe("hostname")
    for (const ex of manifest.settings.properties.domain!.examples ?? []) expect(normalizeDomain(ex)).toBe(ex)
  })
})

describe("DNS check", () => {
  const token = "0123456789abcdef0123456789abcdef"

  it("passes a CNAME to exactly the channel host (routing and ownership in one record)", async () => {
    const r = await checkDns("blog.example.com", TARGET, token, fakeDns({ "blog.example.com": { cname: [`${TARGET}.`] }, [TARGET]: { a: EDGE } }))
    expect(r.ok).toBe(true)
    expect(r.method).toBe("cname")
    expect(r.expected.cname).toBe(`blog.example.com.  CNAME  ${TARGET}.`)
  })

  it("refuses a CNAME to another SeoMeow blog, though it resolves to the same edge", async () => {
    const r = await checkDns("blog.example.com", TARGET, token, fakeDns({ "blog.example.com": { cname: ["other-shop.seomeow.com"] }, "other-shop.seomeow.com": { a: EDGE }, [TARGET]: { a: EDGE } }))
    expect(r.ok).toBe(false)
    expect(r.problems[0]).toContain("CNAME to other-shop.seomeow.com, expected exactly my-shop.seomeow.com")
    expect(r.hints.join(" ")).toContain("another SeoMeow blog")
  })

  it("says what to add when there is no record at all", async () => {
    const r = await checkDns("blog.example.com", TARGET, token, fakeDns({ [TARGET]: { a: EDGE } }))
    expect(r.ok).toBe(false)
    expect(r.problems[0]).toBe("blog.example.com has no CNAME, A or AAAA record yet")
  })

  it("spots Cloudflare's proxy (orange cloud) and says to switch to DNS only", async () => {
    expect(isCloudflareAddress("104.21.3.4")).toBe(true)
    expect(isCloudflareAddress(EDGE[0]!)).toBe(false)
    const r = await checkDns("blog.example.com", TARGET, token, fakeDns({ "blog.example.com": { a: ["104.21.3.4", "172.67.1.1"] }, [TARGET]: { a: EDGE } }))
    expect(r.ok).toBe(false)
    expect(r.hints[0]).toContain("DNS only")
  })

  it("passes A records equal to the blog's addresses only with the TXT code naming this channel", async () => {
    const zone = { "example.com": { a: EDGE }, [TARGET]: { a: EDGE } }
    const noTxt = await checkDns("example.com", TARGET, token, fakeDns(zone))
    expect(noTxt.ok).toBe(false)
    expect(noTxt.problems[0]).toContain(`no TXT record at ${TXT_PREFIX}example.com`)
    const wrongTxt = await checkDns("example.com", TARGET, token, fakeDns({ ...zone, [`${TXT_PREFIX}example.com`]: { txt: [[`${TXT_VALUE_PREFIX}someone-else`]] } }))
    expect(wrongTxt.ok).toBe(false)
    expect(wrongTxt.problems[0]).toContain("another value")
    const ok = await checkDns("example.com", TARGET, token, fakeDns({ ...zone, [`${TXT_PREFIX}example.com`]: { txt: [[TXT_VALUE_PREFIX, token]] } }))
    expect(ok.ok).toBe(true)
    expect(ok.method).toBe("a_txt")
    expect(ok.hints[0]).toContain("follow the edge's current addresses")
  })

  it("refuses addresses that are not the blog's", async () => {
    const r = await checkDns("example.com", TARGET, token, fakeDns({ "example.com": { a: ["203.0.113.7"] }, [TARGET]: { a: EDGE } }))
    expect(r.ok).toBe(false)
    expect(r.problems[0]).toContain("203.0.113.7, which is not my-shop.seomeow.com")
  })

  it("a resolver failure is a failure to retry, not a pass", async () => {
    const r = await checkDns("blog.example.com", TARGET, token, fakeDns({ "blog.example.com": { fail: "ESERVFAIL" }, [TARGET]: { a: EDGE } }))
    expect(r.ok).toBe(false)
    expect(r.problems[0]).toContain("DNS lookup for blog.example.com failed (ESERVFAIL)")
  })

  it("runs through node:dns against a local DNS zone over UDP (CNAME chain, TXT, NXDOMAIN)", async () => {
    const stub = await startDnsStub({
      "blog.example.com": { CNAME: TARGET },
      [TARGET]: { A: EDGE, AAAA: ["2001:db8::1"] },
      "example.com": { A: EDGE },
      [`${TXT_PREFIX}example.com`]: { TXT: [`${TXT_VALUE_PREFIX}${token}`] },
    })
    try {
      const dns = systemResolver([`127.0.0.1:${stub.port}`])
      expect(await dns.resolve4("blog.example.com")).toEqual(EDGE)
      expect(await dns.resolve6(TARGET)).toEqual(["2001:db8::1"])
      const cname = await checkDns("blog.example.com", TARGET, token, dns)
      expect(cname).toMatchObject({ ok: true, method: "cname" })
      const apex = await checkDns("example.com", TARGET, token, dns)
      expect(apex).toMatchObject({ ok: true, method: "a_txt" })
      const none = await checkDns("nothing.example.com", TARGET, token, dns)
      expect(none.ok).toBe(false)
      expect(none.problems[0]).toContain("no CNAME, A or AAAA record yet")
    } finally {
      await stub.close()
    }
  })

  it("the stub answers NXDOMAIN for an unknown name and NODATA for a missing type", () => {
    const query = (name: string, type: number) => {
      const labels = name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]))
      const tail = Buffer.alloc(4)
      tail.writeUInt16BE(type, 0)
      tail.writeUInt16BE(1, 2)
      return Buffer.concat([Buffer.from([0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0]), tail])
    }
    const zone = { "a.example.com": { A: ["192.0.2.1"] } }
    expect(answer(zone, query("x.example.com", 1))![3]! & 0x0f).toBe(3)
    const nodata = answer(zone, query("a.example.com", 16))!
    expect(nodata[3]! & 0x0f).toBe(0)
    expect(nodata.readUInt16BE(6)).toBe(0)
  })
})

describe("installation lifecycle", () => {
  const okDns = (domain: string) => fakeDns({ [domain]: { cname: [TARGET] }, [TARGET]: { a: EDGE } })

  it("is off by default: nothing checked, nothing on the edge", async () => {
    const cd = new CustomDomain(new Registry(memoryStore()), { resolver: okDns("blog.example.com") })
    expect(cd.view("my-shop").status).toBe("off")
    await expect(cd.check("my-shop")).rejects.toBeInstanceOf(ExtensionOffError)
    expect(cd.mappings()).toEqual([])
  })

  it("on -> domain -> check -> live; off removes it at once and keeps the settings; on again needs a fresh check", async () => {
    const registry = new Registry(memoryStore())
    const cd = new CustomDomain(registry, { resolver: okDns("blog.example.com"), probe: { origin: "http://127.0.0.1:9" } })
    cd.enable("my-shop")
    expect(cd.view("my-shop").status).toBe("no_domain")
    await expect(cd.check("my-shop")).rejects.toBeInstanceOf(NoDomainError)
    const v = cd.setDomain("my-shop", "Blog.Example.com")
    expect(v.status).toBe("pending_dns")
    expect(v.records!.txt).toContain(`${TXT_PREFIX}blog.example.com.  TXT  "${TXT_VALUE_PREFIX}`)
    const token = registry.get("my-shop")!.token

    const r = await cd.check("my-shop", { probe: false })
    expect(r.status).toBe("dns_ok")
    expect(cd.mappings()).toEqual([{ domain: "blog.example.com", target: TARGET, channel: "my-shop" }])

    cd.disable("my-shop")
    expect(cd.view("my-shop").status).toBe("off")
    expect(cd.mappings()).toEqual([])
    await expect(cd.check("my-shop")).rejects.toBeInstanceOf(ExtensionOffError)

    const again = cd.enable("my-shop")
    expect(again.domain).toBe("blog.example.com")
    expect(registry.get("my-shop")!.token).toBe(token)
    expect(again.status).toBe("pending_dns")
    expect(cd.mappings()).toEqual([])
    expect((await cd.check("my-shop", { probe: false })).status).toBe("dns_ok")
    expect(cd.mappings()).toHaveLength(1)
    expect(registry.get("my-shop")!.history.map((h) => h.event)).toEqual(["enabled", "domain_set", "dns_ok", "disabled", "enabled", "dns_ok"])
  })

  it("a new domain needs its own check; a removed record makes a live domain `lost` and takes it off the edge", async () => {
    let zone: Parameters<typeof fakeDns>[0] = { "blog.example.com": { cname: [TARGET] }, [TARGET]: { a: EDGE } }
    const cd = new CustomDomain(new Registry(memoryStore()), { resolver: { resolveCname: (n) => fakeDns(zone).resolveCname(n), resolve4: (n) => fakeDns(zone).resolve4(n), resolve6: (n) => fakeDns(zone).resolve6(n), resolveTxt: (n) => fakeDns(zone).resolveTxt(n) } })
    cd.enable("my-shop")
    cd.setDomain("my-shop", "blog.example.com")
    await cd.check("my-shop", { probe: false })
    cd.setDomain("my-shop", "news.example.com")
    expect(cd.view("my-shop").status).toBe("pending_dns")
    expect(cd.mappings()).toEqual([])
    cd.setDomain("my-shop", "blog.example.com")
    expect(cd.view("my-shop").status).toBe("dns_ok")

    zone = { [TARGET]: { a: EDGE } }
    const all = await cd.recheckAll({ probe: false })
    expect(all["my-shop"]).toMatchObject({ status: "lost" })
    expect(cd.view("my-shop").next).toContain("taken off the edge")
    expect(cd.mappings()).toEqual([])
    zone = { "blog.example.com": { cname: [TARGET] }, [TARGET]: { a: EDGE } }
    expect((await cd.check("my-shop", { probe: false })).status).toBe("dns_ok")
  })

  it("one domain, one channel; reset deletes everything and a new enable gets a new code", async () => {
    const registry = new Registry(memoryStore())
    const cd = new CustomDomain(registry, { resolver: okDns("blog.example.com") })
    cd.setDomain("my-shop", "blog.example.com")
    expect(() => cd.setDomain("other-shop", "blog.example.com")).toThrow(ConflictError)
    const token = registry.get("my-shop")!.token
    cd.reset("my-shop")
    expect(registry.get("my-shop")).toBeUndefined()
    expect(cd.view("my-shop").status).toBe("off")
    cd.enable("my-shop")
    expect(registry.get("my-shop")!.token).not.toBe(token)
    expect(registry.get("my-shop")!.settings.domain).toBeUndefined()
    cd.setDomain("other-shop", "blog.example.com")
  })

  it("status `active` only after an HTTPS probe that came after the DNS pass", () => {
    const registry = new Registry(memoryStore())
    registry.enable("my-shop")
    registry.setDomain("my-shop", "blog.example.com")
    registry.recordProbe("my-shop", { outcome: "ok", domain: "blog.example.com", detail: "" })
    registry.recordDns("my-shop", { ok: true, domain: "blog.example.com", method: "cname", problems: [] })
    expect(statusOf(registry.get("my-shop"))).toBe("dns_ok")
    registry.recordProbe("my-shop", { outcome: "ok", domain: "blog.example.com", detail: "" })
    expect(statusOf(registry.get("my-shop"))).toBe("active")
  })
})

describe("edge configs", () => {
  const installations = {
    "my-shop": { enabled: true, rev: 3, enabledRev: 0, settings: { domain: "blog.example.com" }, token: "t", dns: { rev: 2, ok: true, domain: "blog.example.com", checkedAt: "", problems: [] }, history: [] },
    "off-shop": { enabled: false, rev: 3, enabledRev: 0, settings: { domain: "off.example.com" }, token: "t", dns: { rev: 2, ok: true, domain: "off.example.com", checkedAt: "", problems: [] }, history: [] },
    "pending-shop": { enabled: true, rev: 1, enabledRev: 0, settings: { domain: "pending.example.com" }, token: "t", history: [] },
  }
  const mappings = liveMappings(installations)

  it("only live domains: enabled, with a DNS pass after the last enable", () => {
    expect(mappings).toEqual([{ domain: "blog.example.com", target: TARGET, channel: "my-shop" }])
  })

  it("Caddy: on-demand TLS behind the ask endpoint, Host rewrite, HSTS without includeSubDomains, 421 for others", () => {
    const c = caddyfile(mappings, { askUrl: "http://10.0.0.5:8797/ask" })
    expect(c).toContain("ask http://10.0.0.5:8797/ask")
    expect(c).toContain("on_demand")
    expect(c).toContain(`blog.example.com ${TARGET}`)
    expect(c).not.toContain("off.example.com")
    expect(c).toContain("header_up Host {seomeow_channel_host}")
    expect(c).toContain("header_down -Strict-Transport-Security")
    expect(c).toContain('header Strict-Transport-Security "max-age=31536000"')
    expect(c).not.toContain("includeSubDomains")
    expect(c).toContain("421")
    expect(c).toContain("reverse_proxy {seomeow_channel_host}:443")
    expect(caddyfile(mappings, { caddyIssuer: "internal" })).toContain("issuer internal")
  })

  it("nginx: a map, one server per domain with its certificate, certbot lines", () => {
    const n = nginxConf(mappings)
    expect(n).toContain(`blog.example.com ${TARGET};`)
    expect(n).toContain("ssl_certificate /etc/letsencrypt/live/blog.example.com/fullchain.pem;")
    expect(n).toContain(`proxy_set_header Host ${TARGET};`)
    expect(n).toContain("certbot certonly --webroot -w /var/www/acme -d blog.example.com")
    expect(n).toContain("proxy_hide_header Strict-Transport-Security;")
  })

  it("Traefik: a router per domain with the cert resolver, passHostHeader false, no http section when empty", () => {
    const t = traefikDynamic(mappings, { certResolver: "le" }) as { http: { routers: Record<string, { rule: string; tls: { certResolver: string } }>; services: Record<string, { loadBalancer: { passHostHeader: boolean; servers: { url: string }[] } }>; middlewares: Record<string, unknown> } }
    const router = t.http.routers["seomeow-cd-blog-example-com"]!
    expect(router.rule).toBe("Host(`blog.example.com`)")
    expect(router.tls.certResolver).toBe("le")
    expect(t.http.services["seomeow-cd-blog-example-com"]!.loadBalancer).toEqual({ passHostHeader: false, servers: [{ url: `https://${TARGET}` }] })
    expect(t.http.middlewares["seomeow-cd-hsts"]).toEqual({ headers: { stsSeconds: 31536000, stsIncludeSubdomains: false, stsPreload: false } })
    expect(traefikDynamic([])).toEqual({})
  })
})

describe("the service, the proxy and the probe against the offline blog", () => {
  let blog: Awaited<ReturnType<typeof startFixtureBlog>>
  let cd: CustomDomain
  let service: Server
  let proxy: Server
  const DOMAIN = "blog.example.test"

  beforeAll(async () => {
    blog = await startFixtureBlog()
    cd = new CustomDomain(new Registry(memoryStore()), { resolver: fakeDns({ [DOMAIN]: { cname: [FIXTURE_HOST] }, [FIXTURE_HOST]: { a: ["127.0.0.1"] } }) })
    cd.enable(FIXTURE_CHANNEL)
    cd.setDomain(FIXTURE_CHANNEL, DOMAIN)
    await cd.check(FIXTURE_CHANNEL, { probe: false })
    service = await startService({ mappings: () => cd.mappings() }, 0)
    proxy = await startProxy({ mappings: () => cd.mappings(), upstream: blog.url }, 0)
  })
  afterAll(async () => {
    await Promise.all([closeServer(service), closeServer(proxy), closeServer(blog.server)])
  })

  it("ask: 200 for the live domain, 404 for others, 400 for garbage; the edge configs over HTTP", async () => {
    const s = `http://127.0.0.1:${port(service)}`
    expect((await http(`${s}/ask?domain=${DOMAIN}`, "x")).status).toBe(200)
    expect((await http(`${s}/ask?domain=BLOG.example.test.`, "x")).status).toBe(200)
    expect((await http(`${s}/ask?domain=other.example.test`, "x")).status).toBe(404)
    expect((await http(`${s}/ask?domain=https://x`, "x")).status).toBe(400)
    expect(JSON.parse((await http(`${s}/domains`, "x")).body)).toEqual([{ domain: DOMAIN, target: FIXTURE_HOST, channel: FIXTURE_CHANNEL }])
    expect((await http(`${s}/edge/caddy`, "x")).body).toContain(`${DOMAIN} ${FIXTURE_HOST}`)
    expect(JSON.parse((await http(`${s}/edge/traefik`, "x")).body).http.routers).toBeTruthy()
    expect((await http(`${s}/edge/nginx`, "x")).body).toContain(`server_name ${DOMAIN};`)
  })

  it("the proxy serves the blog on the domain: Host rewritten, original host forwarded, HSTS and Location fixed", async () => {
    const p = `http://127.0.0.1:${port(proxy)}`
    const home = await http(`${p}/`, DOMAIN)
    expect(home.status).toBe(200)
    expect(home.body).toContain("<h1>Demo Site</h1>")
    expect(home.headers["strict-transport-security"]).toBe("max-age=31536000")
    const seen = blog.requests.at(-1)!
    expect(seen).toMatchObject({ host: FIXTURE_HOST, forwardedHost: DOMAIN, customDomain: DOMAIN })
    const old = await http(`${p}/old`, DOMAIN)
    expect(old.status).toBe(308)
    expect(old.headers.location).toBe(`https://${DOMAIN}/post/1-hello`)
    const dash = await http(`${p}/dashboard/extensions`, DOMAIN)
    expect(dash.status).toBe(302)
    expect(dash.headers.location).toBe(`https://${FIXTURE_HOST}/dashboard/extensions`)
    expect((await http(`${p}/`, "other.example.test")).status).toBe(421)
    expect(rewriteLocation("https://my-shop.seomeow.com", TARGET, "blog.example.com")).toBe("https://blog.example.com")
    expect(rewriteLocation("https://my-shop.seomeow.com.evil.test/x", TARGET, "blog.example.com")).toBe("https://my-shop.seomeow.com.evil.test/x")
  })

  it("rewriteLocation matches the blog host literally: a dot is a dot, not any character", () => {
    expect(rewriteLocation("http://MY-SHOP.seomeow.com/post/1?x=1", TARGET, "blog.example.com")).toBe("https://blog.example.com/post/1?x=1")
    // With the host turned into a regex, "." matched any character: my-shopXseomeow.com passed.
    expect(rewriteLocation("https://my-shopXseomeowYcom/x", TARGET, "blog.example.com")).toBe("https://my-shopXseomeowYcom/x")
    expect(rewriteLocation("https://my-shop.seomeow.comm/x", TARGET, "blog.example.com")).toBe("https://my-shop.seomeow.comm/x")
    expect(rewriteLocation("https://evil.test/https://my-shop.seomeow.com/x", TARGET, "blog.example.com")).toBe("https://evil.test/https://my-shop.seomeow.com/x")
    expect(rewriteLocation("/post/1", TARGET, "blog.example.com")).toBe("/post/1")
    expect(rewriteLocation("ftp://my-shop.seomeow.com/x", TARGET, "blog.example.com")).toBe("ftp://my-shop.seomeow.com/x")
  })

  it("the probe: ok through the proxy, http_error straight to a blog that does not know the domain", async () => {
    expect((await probeDomain(DOMAIN, FIXTURE_HOST, { origin: `http://127.0.0.1:${port(proxy)}` })).outcome).toBe("ok")
    expect((await probeDomain(DOMAIN, FIXTURE_HOST, { origin: blog.url })).outcome).toBe("http_error")
    expect((await probeDomain(DOMAIN, "someone-else.seomeow.com", { origin: `http://127.0.0.1:${port(proxy)}` })).outcome).toBe("wrong_blog")
    expect((await probeDomain(DOMAIN, FIXTURE_HOST, { origin: "http://127.0.0.1:9", timeoutMs: 1000 })).outcome).toBe("unreachable")
  })

  it("turned off: ask 404 and the proxy 421 at once, without a restart", async () => {
    cd.disable(FIXTURE_CHANNEL)
    try {
      expect((await http(`http://127.0.0.1:${port(service)}/ask?domain=${DOMAIN}`, "x")).status).toBe(404)
      expect((await http(`http://127.0.0.1:${port(proxy)}/`, DOMAIN)).status).toBe(421)
      expect(JSON.parse((await http(`http://127.0.0.1:${port(service)}/edge/traefik`, "x")).body)).toEqual({})
    } finally {
      cd.enable(FIXTURE_CHANNEL)
      await cd.check(FIXTURE_CHANNEL, { probe: false })
    }
  })
})

const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
})()

describe.skipIf(!hasOpenssl)("the HTTPS probe reads the certificate", () => {
  const dir = mkdtempSync(join(tmpdir(), "cd-probe-"))
  const cert = (name: string, subject: string, san: string) => {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", subject, "-addext", `subjectAltName=${san}`, "-keyout", join(dir, `${name}.key`), "-out", join(dir, `${name}.crt`)], { stdio: "ignore" })
    return { key: readFileSync(join(dir, `${name}.key`)), cert: readFileSync(join(dir, `${name}.crt`), "utf8") }
  }
  const serve = (pair: { key: Buffer; cert: string }) =>
    new Promise<Server>((resolve) => {
      const s = createHttpsServer(pair, (req, res) => {
        res.writeHead(req.headers.host === "blog.example.test" ? 200 : 404, { "content-type": "application/json" })
        res.end(JSON.stringify({ baseLink: `https://${TARGET}` }))
      })
      s.listen(0, "127.0.0.1", () => resolve(s as unknown as Server))
    })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it("ok with a valid certificate for the domain; edge_default_cert for Traefik's default; cert_mismatch otherwise", async () => {
    const good = cert("good", "/CN=blog.example.test", "DNS:blog.example.test")
    const traefik = cert("traefik", "/CN=TRAEFIK DEFAULT CERT", "DNS:x.traefik.default")
    const wildcard = cert("wild", "/CN=*.seomeow.com", "DNS:*.seomeow.com")
    for (const [pair, ca, outcome] of [[good, good.cert, "ok"], [traefik, undefined, "edge_default_cert"], [wildcard, wildcard.cert, "cert_mismatch"], [good, undefined, "cert_mismatch"]] as const) {
      const s = await serve(pair)
      try {
        const r = await probeDomain("blog.example.test", TARGET, { origin: `https://127.0.0.1:${port(s)}`, ...(ca ? { ca } : {}) })
        expect(r.outcome, `${outcome}: ${r.detail}`).toBe(outcome)
      } finally {
        await closeServer(s)
      }
    }
  })

  it("verifies the certificate during the handshake: a bad one is refused before any request is sent", async () => {
    const good = cert("good2", "/CN=blog.example.test", "DNS:blog.example.test")
    const other = cert("other2", "/CN=blog.example.test", "DNS:blog.example.test")
    const expired = (() => {
      // A certificate that is already expired, trusted as its own CA: only the dates are wrong.
      // `-not_before`/`-not_after` need OpenSSL 3.4+ (older ones and LibreSSL skip this case).
      try {
        execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-subj", "/CN=blog.example.test", "-addext", "subjectAltName=DNS:blog.example.test", "-not_before", "20200101000000Z", "-not_after", "20200102000000Z", "-keyout", join(dir, "old.key"), "-out", join(dir, "old.crt")], { stdio: "ignore" })
        return { key: readFileSync(join(dir, "old.key")), cert: readFileSync(join(dir, "old.crt"), "utf8") }
      } catch {
        return null
      }
    })()
    let requests = 0
    const serveCounting = (pair: { key: Buffer; cert: string }) =>
      new Promise<Server>((resolve) => {
        const s = createHttpsServer(pair, (_req, res) => {
          requests++
          res.writeHead(200, { "content-type": "application/json" })
          res.end(JSON.stringify({ baseLink: `https://${TARGET}` }))
        })
        s.listen(0, "127.0.0.1", () => resolve(s as unknown as Server))
      })
    // [server certificate, trusted CA, why it must fail]
    const cases: [typeof good, string | undefined, RegExp][] = [
      [good, undefined, /SELF_SIGNED|self-signed/i], // not trusted by the system roots
      [good, other.cert, /SELF_SIGNED|UNABLE_TO_VERIFY|self-signed|verify/i], // trusted CA is a different key with the same name
      ...(expired ? [[expired, expired.cert, /CERT_HAS_EXPIRED|expired/i] as [typeof good, string, RegExp]] : []),
    ]
    for (const [pair, ca, why] of cases) {
      const s = await serveCounting(pair)
      try {
        requests = 0
        const r = await probeDomain("blog.example.test", TARGET, { origin: `https://127.0.0.1:${port(s)}`, ...(ca ? { ca } : {}) })
        expect(r.outcome, r.detail).toBe("cert_mismatch")
        expect(r.detail).toMatch(why)
        expect(r.certificate?.subject).toContain("CN=blog.example.test")
        expect(requests, "no HTTP request may cross a connection with a bad certificate").toBe(0)
      } finally {
        await closeServer(s)
      }
    }
    // The same server with its own certificate trusted: the request goes through.
    const s = await serveCounting(good)
    try {
      requests = 0
      expect((await probeDomain("blog.example.test", TARGET, { origin: `https://127.0.0.1:${port(s)}`, ca: good.cert })).outcome).toBe("ok")
      expect(requests).toBe(1)
      // A trusted certificate for another name is refused by the name check, also before the request.
      requests = 0
      const wrongName = await probeDomain("shop.example.test", TARGET, { origin: `https://127.0.0.1:${port(s)}`, ca: good.cert })
      expect(wrongName.outcome).toBe("cert_mismatch")
      expect(wrongName.detail).toMatch(/ERR_TLS_CERT_ALTNAME_INVALID|altnames/i)
      expect(requests).toBe(0)
    } finally {
      await closeServer(s)
    }
  })

  it("the probe source never turns certificate verification off", () => {
    const src = readFileSync(join(__dirname, "../src/probe.ts"), "utf8")
    expect(src).not.toMatch(/rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED/)
  })
})

describe("command line", () => {
  const dir = mkdtempSync(join(tmpdir(), "cd-cli-"))
  const env = { SEOMEOW_CUSTOM_DOMAIN_STATE: join(dir, "state.json"), SEOMEOW_CUSTOM_DOMAIN_BLOG: "https://my-shop.seomeow.com" }
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const run = async (...args: string[]) => {
    const lines: string[] = []
    const code = await main(args, env, (s) => lines.push(s))
    return { code, text: lines.join("\n") }
  }

  it("needs no key: runs with only the state path and the blog in the environment", async () => {
    const r = await run("status")
    expect(r.code).toBe(0)
    expect(r.text).toContain("off (off by default)")
  })

  it("refuses a check while off, a bad domain, an unknown setting; shows the records to add", async () => {
    expect((await run("check")).text).toContain("turned off")
    expect((await run("set", "domain", "https://blog.example.com")).code).toBe(1)
    expect((await run("set", "colour", "red")).text).toContain("the only setting is domain")
    expect((await run("enable")).code).toBe(0)
    const set = await run("set", "domain", "blog.example.com")
    expect(set.text).toContain("blog.example.com.  CNAME  my-shop.seomeow.com.")
    expect(set.text).toContain('"DNS only"')
    const status = await run("status", "--json")
    expect(JSON.parse(status.text)).toMatchObject({ status: "pending_dns", domain: "blog.example.com", enabled: true })
    expect((await run("edge", "caddy")).text).toContain("0 verified domain(s)")
    expect((await run("edge", "nothing")).code).not.toBe(0)
  }, 30_000)

  it("the offline demo runs the whole flow and saves its artifacts", async () => {
    const out = join(dir, "demo")
    const r = await run("demo", "--source", "fixture", "--out", out)
    expect(r.code).toBe(0)
    expect(r.text).toContain("1. default: off; ask(blog.example.test) = 404")
    expect(r.text).toContain("4. local DNS zone")
    expect(r.text).toContain("status dns_ok; ask = 200")
    expect(r.text).toContain("7. probe through the local proxy: ok")
    expect(r.text).toContain("9. off: status off; ask = 404; proxy -> 421")
    expect(r.text).toContain("10. on again: status pending_dns, domain blog.example.test, same TXT code true")
    expect(r.text).toContain("11. fresh check in the local zone: dns_ok; ask = 200; proxy -> 200")
    for (const f of ["demo-log.txt", "05-proxy-home.html", "edge/Caddyfile", "edge/nginx.conf", "edge/traefik.json", "08-history.json"]) expect(existsSync(join(out, f)), f).toBe(true)
  }, 30_000)
})
