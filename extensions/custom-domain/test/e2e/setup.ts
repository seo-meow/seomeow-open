/**
 * For the edge end-to-end scripts (edge/caddy-e2e.sh, edge/traefik-e2e.sh): an installation whose
 * domain passed the DNS check against a local DNS zone (nobody's real DNS is touched), then the
 * domain service on --host:--port reading the same state file, so `npm run disable` in another
 * shell takes the domain off at once.
 *
 *   tsx --conditions=source test/e2e/setup.ts --state out/e2e/state.json --domain blog.example.test \
 *       [--blog https://alexandr-palchikov.seomeow.com] [--host 0.0.0.0] [--port 8797]
 */
import { lookup } from "node:dns/promises"

import { systemResolver } from "../../src/dns.js"
import { startDnsStub } from "../../src/dnsstub.js"
import { startService } from "../../src/server.js"
import { CustomDomain } from "../../src/service.js"
import { fileStore, Registry } from "../../src/state.js"

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? fallback : process.argv[i + 1]
}
const state = arg("state", "out/e2e/state.json")!
const domain = arg("domain", "blog.example.test")!
const blog = arg("blog", "https://alexandr-palchikov.seomeow.com")!
const channel = CustomDomain.key(blog)
const target = `${channel}.seomeow.com`

const targetA = arg("target-a")?.split(",") ?? (await lookup(target, { all: true, family: 4 })).map((a) => a.address)
const stub = await startDnsStub({ [domain]: { CNAME: target }, [target]: { A: targetA } })
const registry = new Registry(fileStore(state))
const cd = new CustomDomain(registry, { resolver: systemResolver([`127.0.0.1:${stub.port}`]) })
cd.enable(channel)
cd.setDomain(channel, domain)
const report = await cd.check(channel, { probe: false })
await stub.close()
console.log(`setup: ${domain} -> ${target}: DNS ${report.dns.ok ? `ok (${report.dns.method})` : `failed: ${report.dns.problems.join("; ")}`}, status ${report.status}`)
if (!report.dns.ok) process.exit(1)

const port = Number(arg("port", "8797"))
const host = arg("host", "127.0.0.1")!
await startService({ mappings: () => cd.mappings(), onAsk: (d, ok) => console.log(`ask ${d}: ${ok ? 200 : 404}`) }, port, host)
console.log(`setup: service on http://${host}:${port}`)
