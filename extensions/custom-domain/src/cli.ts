/**
 * Command line of the custom-domain extension. Run from extensions/custom-domain:
 *
 *   npm run status                                  on/off, domain, status, the DNS records to add, last checks
 *   npm run enable | npm run disable                on / off (domain, TXT code and history are kept)
 *   npm run cli -- set domain blog.example.com      the domain (manifest setting `domain`)
 *   npm run cli -- unset domain
 *   npm run check -- [--no-probe]                   DNS check, then the HTTPS probe through SeoMeow's edge
 *   npm run cli -- recheck                          re-check every enabled installation (cron); a broken one becomes `lost`
 *   npm run edge -- caddy|nginx|traefik [--out f]   the edge config for the live domains
 *   npm run serve -- [--port 8797] [--proxy-port 8088] [--recheck 3600]
 *                                                   the ask endpoint and edge configs; with --proxy-port also the proxy
 *   npm run cli -- probe [--probe-origin https://127.0.0.1:8443 --probe-ca root.crt]   the HTTPS probe alone
 *   npm run cli -- history | reset
 *   npm run demo -- [--out out] [--source fixture]  the whole flow end to end, saved to out/
 *
 * Options: --blog <channel or blog URL> (or SEOMEOW_CUSTOM_DOMAIN_BLOG), --dns 1.1.1.1 or 127.0.0.1:5353
 * (SEOMEOW_CUSTOM_DOMAIN_DNS), --json. No third-party key is needed.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { request as httpRequest, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join, resolve } from "node:path"
import { lookup } from "node:dns/promises"

import { type DnsResolver, systemResolver } from "./dns.js"
import { startDnsStub, type Zone } from "./dnsstub.js"
import { DomainError } from "./domain.js"
import { caddyfile, type EdgeOptions, nginxConf, traefikDynamic } from "./edge.js"
import { FIXTURE_CHANNEL, FIXTURE_HOST, startFixtureBlog } from "./fixtures.js"
import { probeDomain } from "./probe.js"
import { startProxy } from "./proxy.js"
import { startService } from "./server.js"
import { CustomDomain, ExtensionOffError, NoDomainError } from "./service.js"
import { ConflictError, fileStore, Registry } from "./state.js"

const DEFAULT_BLOG = "https://alexandr-palchikov.seomeow.com"

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
function bool(args: string[], name: string): boolean {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return false
  args.splice(i, 1)
  return true
}

function edgeOptions(args: string[], env: Record<string, string | undefined>): EdgeOptions {
  const upstream = flag(args, "upstream") ?? env.SEOMEOW_CUSTOM_DOMAIN_UPSTREAM
  const issuer = flag(args, "issuer")
  const listen = flag(args, "listen")
  return {
    askUrl: flag(args, "ask") ?? env.SEOMEOW_CUSTOM_DOMAIN_ASK_URL ?? "http://127.0.0.1:8797/ask",
    ...(upstream ? { upstream: { url: upstream } } : {}),
    ...(issuer === "internal" ? { caddyIssuer: "internal" as const } : {}),
    ...(env.SEOMEOW_CUSTOM_DOMAIN_ACME_EMAIL ? { acmeEmail: env.SEOMEOW_CUSTOM_DOMAIN_ACME_EMAIL } : {}),
    ...(listen ? { listen } : {}),
  }
}

export function renderEdge(kind: string, cd: CustomDomain, opts: EdgeOptions): string {
  const m = cd.mappings()
  if (kind === "caddy") return caddyfile(m, opts)
  if (kind === "nginx") return nginxConf(m, opts)
  if (kind === "traefik") return `${JSON.stringify(traefikDynamic(m, opts), null, 2)}\n`
  throw new Error(`edge: expected caddy, nginx or traefik, got ${kind ?? "nothing"}`)
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, out: (s: string) => void = console.log): Promise<number> {
  const args = [...argv]
  const json = bool(args, "json")
  const blog = flag(args, "blog") ?? env.SEOMEOW_CUSTOM_DOMAIN_BLOG ?? DEFAULT_BLOG
  const dnsServers = (flag(args, "dns") ?? env.SEOMEOW_CUSTOM_DOMAIN_DNS ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  const statePath = resolve(env.SEOMEOW_CUSTOM_DOMAIN_STATE ?? ".data/state.json")
  const probeOrigin = flag(args, "probe-origin")
  const probeCa = flag(args, "probe-ca")
  const [cmd = "status", ...rest] = args
  const print = (v: unknown, text: string) => out(json ? JSON.stringify(v, null, 2) : text)

  if (cmd === "demo") return demo(rest, env, out)

  let channel: string
  try {
    channel = CustomDomain.key(blog)
  } catch (e) {
    out(`custom-domain: ${(e as Error).message}`)
    return 2
  }
  const cd = new CustomDomain(new Registry(fileStore(statePath)), {
    resolver: systemResolver(dnsServers),
    probe: { ...(probeOrigin ? { origin: probeOrigin } : {}), ...(probeCa ? { ca: readFileSync(probeCa, "utf8") } : {}) },
  })

  try {
    switch (cmd) {
      case "status": {
        const v = cd.view(channel)
        print(v, statusText(v))
        return 0
      }
      case "enable":
        print(cd.enable(channel), `custom-domain: on for ${channel}. ${cd.view(channel).next}`)
        return 0
      case "disable":
        print(cd.disable(channel), `custom-domain: off for ${channel}. The domain is no longer served by the edge; domain, TXT code and history are kept.`)
        return 0
      case "set": {
        const [key, value] = rest
        if (key !== "domain") throw new DomainError(`unknown setting: ${key ?? "(none)"}; the only setting is domain`)
        const v = cd.setDomain(channel, value)
        print(v, `custom-domain: domain ${v.domain} for ${channel}.\n${recordsText(v)}`)
        return 0
      }
      case "unset":
        if (rest[0] !== "domain") throw new DomainError("unknown setting; the only setting is domain")
        print(cd.removeDomain(channel), `custom-domain: domain removed for ${channel}.`)
        return 0
      case "check": {
        const report = await cd.check(channel, { probe: !rest.includes("--no-probe") })
        print(report, checkText(report))
        return report.dns.ok ? 0 : 1
      }
      case "recheck": {
        const all = await cd.recheckAll({ probe: !rest.includes("--no-probe") })
        print(all, Object.entries(all).map(([c, r]) => `${c}: ${"error" in r ? r.error : r.status}`).join("\n") || "custom-domain: nothing to re-check (no enabled installation with a domain)")
        return 0
      }
      case "edge": {
        const opts = edgeOptions(rest, env)
        const outFile = flag(rest, "out")
        if (!["caddy", "nginx", "traefik"].includes(rest[0] ?? "")) {
          out(`custom-domain: edge: expected caddy, nginx or traefik, got ${rest[0] ?? "nothing"}`)
          return 2
        }
        const text = renderEdge(rest[0]!, cd, opts)
        if (outFile) {
          writeFileSync(outFile, text)
          out(`custom-domain: wrote ${outFile} (${cd.mappings().length} live domain(s))`)
        } else out(text)
        return 0
      }
      case "probe": {
        // The HTTPS probe alone, for an edge that is not the public one: --probe-origin https://127.0.0.1:8443 --probe-ca root.crt
        const r = cd.registry.get(channel)
        if (!r?.enabled) throw new ExtensionOffError(`custom-domain is turned off for ${channel}: nothing is checked. Turn it on: npm run enable`)
        if (!r.settings.domain) throw new NoDomainError("no domain set: npm run cli -- set domain blog.example.com")
        const result = await probeDomain(r.settings.domain, `${channel}.seomeow.com`, { ...(probeOrigin ? { origin: probeOrigin } : {}), ...(probeCa ? { ca: readFileSync(probeCa, "utf8") } : {}) })
        cd.registry.recordProbe(channel, { outcome: result.outcome, domain: r.settings.domain, detail: result.detail })
        print(result, `HTTPS ${result.outcome}: ${result.detail}${result.certificate ? `\n  certificate: ${result.certificate.subject}; issuer ${result.certificate.issuer}; ${result.certificate.altNames}; until ${result.certificate.validTo}` : ""}\nstatus: ${cd.view(channel).status}`)
        return result.outcome === "ok" ? 0 : 1
      }
      case "history":
        print(cd.registry.get(channel)?.history ?? [], (cd.registry.get(channel)?.history ?? []).map((h) => `${h.at}  ${h.event}${h.detail ? `  ${h.detail}` : ""}`).join("\n") || "no history")
        return 0
      case "reset":
        cd.reset(channel)
        out(`custom-domain: deleted the installation of ${channel} (domain, TXT code, checks, history)`)
        return 0
      case "serve": {
        const port = Number(flag(rest, "port") ?? env.SEOMEOW_CUSTOM_DOMAIN_PORT ?? 8797)
        const proxyPort = flag(rest, "proxy-port")
        const recheck = Number(flag(rest, "recheck") ?? 0)
        const opts = edgeOptions(rest, env)
        await startService({ mappings: () => cd.mappings(), edge: opts, onAsk: (d, ok) => out(`ask ${d}: ${ok ? "200" : "404"}`) }, port)
        out(`custom-domain: service on http://127.0.0.1:${port} (/ask?domain=, /domains, /edge/caddy, /edge/nginx, /edge/traefik)`)
        if (proxyPort) {
          await startProxy({ mappings: () => cd.mappings(), ...(opts.upstream && opts.upstream !== "public" ? { upstream: opts.upstream.url } : {}), onRequest: (r) => out(`proxy ${r.host}${r.path} -> ${r.status}`) }, Number(proxyPort))
          out(`custom-domain: proxy on http://127.0.0.1:${proxyPort} (Host: <live domain>)`)
        }
        if (recheck > 0) {
          const every = Math.max(60, recheck) * 1000
          setInterval(() => void cd.recheckAll().then((r) => out(`recheck: ${JSON.stringify(Object.fromEntries(Object.entries(r).map(([c, x]) => [c, "error" in x ? x.error : x.status])))}`)), every)
        }
        return await new Promise<number>(() => {})
      }
      default:
        out(`custom-domain: unknown command ${cmd}. See the header of src/cli.ts or README.md`)
        return 2
    }
  } catch (e) {
    if (e instanceof DomainError || e instanceof ConflictError || e instanceof ExtensionOffError || e instanceof NoDomainError) {
      out(`custom-domain: ${e.message}`)
      return 1
    }
    throw e
  }
}

function recordsText(v: ReturnType<CustomDomain["view"]>): string {
  if (!v.records) return ""
  return [
    "Add ONE of these in the DNS of your domain:",
    `  subdomain (recommended):  ${v.records.cname}`,
    `  root domain:              A/AAAA records equal to ${v.target}'s addresses, plus`,
    `                            ${v.records.txt}`,
    "In Cloudflare: \"DNS only\" (grey cloud). Then: npm run check",
  ].join("\n")
}

function statusText(v: ReturnType<CustomDomain["view"]>): string {
  return [
    `custom-domain for ${v.channel} (${v.target}): ${v.status}${v.enabled ? "" : " (off by default)"}`,
    `domain: ${v.domain ?? "not set"}`,
    v.dns ? `last DNS check: ${v.dns.checkedAt} ${v.dns.ok ? `ok (${v.dns.method})` : `failed: ${v.dns.problems[0] ?? ""}`}` : "last DNS check: never",
    v.probe ? `last HTTPS probe: ${v.probe.checkedAt} ${v.probe.outcome}: ${v.probe.detail}` : "last HTTPS probe: never",
    `next: ${v.next}`,
    v.records ? recordsText(v) : "",
  ].filter(Boolean).join("\n")
}

function checkText(r: Awaited<ReturnType<CustomDomain["check"]>>): string {
  const lines = [`DNS ${r.dns.ok ? `ok (${r.dns.method})` : "failed"}: ${r.dns.domain} -> ${r.dns.target}`]
  lines.push(`  found: CNAME ${r.dns.found.cname.join(", ") || "-"}; A ${r.dns.found.a.join(", ") || "-"}; AAAA ${r.dns.found.aaaa.join(", ") || "-"}; TXT ${r.dns.found.txt.join(" | ") || "-"}`)
  for (const p of r.dns.problems) lines.push(`  problem: ${p}`)
  for (const h of r.dns.hints) lines.push(`  hint: ${h}`)
  if (!r.dns.ok) lines.push(`  expected: ${r.dns.expected.cname}`, `        or: A/AAAA = ${r.dns.found.targetA.join(", ")} + ${r.dns.expected.txt}`)
  if (r.probe) lines.push(`HTTPS ${r.probe.outcome}: ${r.probe.detail}`)
  lines.push(`status: ${r.status}`)
  return lines.join("\n")
}

/* ------------------------------------------------------------------------------------------------ */

function get(url: string, host: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolveGet, reject) => {
    const u = new URL(url)
    const req = httpRequest({ host: u.hostname, port: u.port, path: `${u.pathname}${u.search}`, headers: { host, "user-agent": "SeoMeow-CustomDomain-demo/0.1" }, timeout: 60_000 }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (c: Buffer) => chunks.push(c))
      res.on("end", () => resolveGet({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }))
      res.on("error", reject)
    })
    req.on("timeout", () => req.destroy(new Error("timeout")))
    req.on("error", reject)
    req.end()
  })
}

const close = (s: Server) => new Promise<void>((r) => s.close(() => r()))

/**
 * The whole flow on a fresh state file in --out, so the demo never touches .data/:
 * off by default -> on -> domain -> real DNS (fails: nobody added a record) -> a local DNS zone with
 * the CNAME (passes) -> HTTPS probe of the real edge (no certificate yet) -> the ask endpoint and the
 * local proxy serving the live blog under the custom domain -> edge configs -> off (gone from the
 * edge) -> on again (same domain, needs a fresh check) -> check -> live again.
 */
async function demo(argv: string[], env: Record<string, string | undefined>, out: (s: string) => void): Promise<number> {
  const args = [...argv]
  const offline = (flag(args, "source") ?? env.SEOMEOW_CUSTOM_DOMAIN_SOURCE) === "fixture"
  const outDir = resolve(flag(args, "out") ?? "out")
  const domain = flag(args, "domain") ?? "blog.example.test"
  const blogArg = flag(args, "blog") ?? env.SEOMEOW_CUSTOM_DOMAIN_BLOG ?? DEFAULT_BLOG
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(join(outDir, "edge"), { recursive: true })
  const log: string[] = []
  const say = (s: string) => {
    log.push(s)
    out(s)
  }
  const save = (name: string, data: unknown) => writeFileSync(join(outDir, name), typeof data === "string" ? data : `${JSON.stringify(data, null, 2)}\n`)

  const fixture = offline ? await startFixtureBlog() : null
  const channel = offline ? FIXTURE_CHANNEL : CustomDomain.key(blogArg)
  const target = offline ? FIXTURE_HOST : `${channel}.seomeow.com`
  say(`demo: ${offline ? "offline, made-up blog demo-site.seomeow.com on 127.0.0.1" : `live blog https://${target}`}; custom domain ${domain}; state ${join(outDir, "state.json")}`)

  // The blog's real addresses go into the local zone, so the CNAME chain ends where the real one would.
  const targetA = offline ? ["127.0.0.1"] : (await lookup(target, { all: true, family: 4 })).map((a) => a.address)
  let token = ""
  const zone: Zone = { [target]: { A: targetA } }
  const stub = await startDnsStub(zone)
  const localDns = systemResolver([`127.0.0.1:${stub.port}`])
  const realDns: DnsResolver = offline ? localDns : systemResolver()

  const registry = new Registry(fileStore(join(outDir, "state.json")))
  const live = new CustomDomain(registry, { resolver: realDns, probe: offline ? { origin: fixture!.url } : {} })
  const zoned = new CustomDomain(registry, { resolver: localDns, probe: offline ? { origin: fixture!.url } : {} })

  const service = await startService({ mappings: () => live.mappings(), edge: { askUrl: "http://127.0.0.1:8797/ask" } }, 0)
  const servicePort = (service.address() as AddressInfo).port
  const proxy = await startProxy({ mappings: () => live.mappings(), ...(fixture ? { upstream: fixture.url } : {}) }, 0)
  const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  const ask = async (d: string) => (await get(`http://127.0.0.1:${servicePort}/ask?domain=${encodeURIComponent(d)}`, "service")).status

  try {
    say(`1. default: ${live.view(channel).status}; ask(${domain}) = ${await ask(domain)}`)
    live.enable(channel)
    const v = live.setDomain(channel, domain)
    token = registry.get(channel)!.token
    save("01-status-after-set-domain.json", v)
    say(`2. on, domain set: ${v.status}. Records to add:\n   ${v.records!.cname}\n   ${v.records!.txt}`)

    const real = await live.check(channel)
    save("02-check-real-dns.json", real)
    say(`3. ${offline ? "local" : "real"} DNS before any record: ${real.dns.ok ? "ok" : `failed - ${real.dns.problems[0]}`}; status ${real.status}; ask = ${await ask(domain)}`)

    zone[domain] = { CNAME: target }
    const passed = await zoned.check(channel, { probe: false })
    save("03-check-local-zone.json", passed)
    say(`4. local DNS zone (127.0.0.1:${stub.port}) with "${domain} CNAME ${target}": ${passed.dns.ok ? `ok (${passed.dns.method})` : passed.dns.problems[0]}; status ${passed.status}; ask = ${await ask(domain)}; ask(other.example.test) = ${await ask("other.example.test")}`)

    const probe = (await zoned.check(channel)).probe
    save("04-probe.json", probe ?? null)
    say(`5. HTTPS probe through ${offline ? "the offline blog (no edge in front, so it does not know the domain)" : "SeoMeow's real edge"} with SNI/Host ${domain}: ${probe?.outcome} - ${probe?.detail}`)

    const home = await get(`${proxyUrl}/`, domain)
    const api = await get(`${proxyUrl}/api/v1/channel`, domain)
    const unknown = await get(`${proxyUrl}/`, "other.example.test")
    const dash = await get(`${proxyUrl}/dashboard/extensions`, domain)
    save("05-proxy-home.html", home.body)
    save("05-proxy-home.headers.json", { status: home.status, headers: home.headers })
    save("06-proxy-api-channel.json", api.body)
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(home.body)?.[1] ?? ""
    const canonical = /<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i.exec(home.body)?.[1] ?? /<link[^>]+href="([^"]+)"[^>]+rel="canonical"/i.exec(home.body)?.[1] ?? ""
    say(`6. proxy ${proxyUrl} with Host ${domain}: / -> ${home.status} (${home.body.length} bytes, title "${title}", canonical ${canonical || "none"}, HSTS "${home.headers["strict-transport-security"]}"); /api/v1/channel -> ${api.status} baseLink ${(() => { try { return JSON.parse(api.body).baseLink } catch { return "?" } })()}; /dashboard/extensions -> ${dash.status} ${dash.headers.location}; Host other.example.test -> ${unknown.status}`)

    const viaProxy = await probeDomain(domain, target, { origin: proxyUrl })
    save("07-probe-via-local-proxy.json", viaProxy)
    say(`7. probe through the local proxy: ${viaProxy.outcome} - ${viaProxy.detail}`)

    const edgeOpts: EdgeOptions = { askUrl: "http://127.0.0.1:8797/ask" }
    for (const [file, kind] of [["Caddyfile", "caddy"], ["nginx.conf", "nginx"], ["traefik.json", "traefik"]] as const) writeFileSync(join(outDir, "edge", file), renderEdge(kind, live, edgeOpts))
    say(`8. edge configs for ${live.mappings().length} live domain(s): ${join(outDir, "edge")}/{Caddyfile,nginx.conf,traefik.json}`)

    live.disable(channel)
    const offHome = await get(`${proxyUrl}/`, domain)
    let offCheck = ""
    try {
      await live.check(channel)
    } catch (e) {
      offCheck = (e as Error).message
    }
    writeFileSync(join(outDir, "edge", "Caddyfile.after-disable"), renderEdge("caddy", live, edgeOpts))
    say(`9. off: status ${live.view(channel).status}; ask = ${await ask(domain)}; proxy -> ${offHome.status}; live domains ${live.mappings().length}; check refuses: "${offCheck}"; domain kept: ${registry.get(channel)!.settings.domain}`)

    const again = live.enable(channel)
    const sameToken = registry.get(channel)!.token === token
    say(`10. on again: status ${again.status}, domain ${again.domain}, same TXT code ${sameToken}; ask = ${await ask(domain)} until a fresh check`)
    const re = await zoned.check(channel, { probe: false })
    say(`11. fresh check in the local zone: ${re.status}; ask = ${await ask(domain)}; proxy -> ${(await get(`${proxyUrl}/`, domain)).status}`)

    save("08-history.json", registry.get(channel)!.history)
    save("demo-log.txt", `${log.join("\n")}\n`)
    say(`saved: ${outDir}`)
    return 0
  } finally {
    await Promise.all([close(service), close(proxy), stub.close(), ...(fixture ? [close(fixture.server)] : [])])
  }
}

const invokedDirectly = process.argv[1] && /cli\.(ts|js)$/.test(process.argv[1])
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exitCode = code
    },
    (e) => {
      console.error(`custom-domain: ${(e as Error).stack ?? e}`)
      process.exitCode = 1
    },
  )
}
