/**
 * Outgoing requests to addresses the owner typed in (the webhook, the site's home page).
 *
 * SSRF guard: the host is resolved once, every address is checked against private, loopback,
 * link-local, CGNAT, multicast and reserved ranges (169.254.169.254 included), and the connection
 * goes to the checked address itself (the lookup is pinned), so a second DNS answer cannot swap it
 * (DNS rebinding). Redirects are not followed for webhooks. Loopback is allowed only with
 * `allowLocal` (SEOMEOW_SITE_SYNC_ALLOW_LOCAL=1: local receivers, tests, the demo).
 */
import { lookup as dnsLookup } from "node:dns/promises"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import { BlockList, isIP } from "node:net"

import { isLoopbackHost } from "./settings.js"

export class AddressError extends Error {}

const blocked = new BlockList()
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4")
// fec0::/10 (old site-local), 2002::/16 (6to4, can wrap a private IPv4), 100::/64 (discard). IPv4-mapped
// addresses (::ffff:a.b.c.d and ::ffff:XXXX:XXXX) are checked as the IPv4 address they carry.
for (const [net, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96],
  ["2002::", 16], ["100::", 64],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6")
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return blocked.check(address, "ipv4")
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
    if (mapped) return blocked.check(mapped[1]!, "ipv4")
    const hex = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address)
    if (hex) {
      const hi = parseInt(hex[1]!, 16)
      const lo = parseInt(hex[2]!, 16)
      return blocked.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, "ipv4")
    }
    return blocked.check(address, "ipv6")
  }
  return true
}

export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>
export const systemLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true })

/** Resolves the host and returns one address that may be contacted, or throws `AddressError`. */
export async function resolveSafe(url: URL, opts: { allowLocal?: boolean; lookup?: Lookup } = {}): Promise<{ address: string; family: number }> {
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const local = isLoopbackHost(host)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local && opts.allowLocal)) {
    throw new AddressError(`${url.origin}: https only`)
  }
  const literal = isIP(host)
  const addresses = literal ? [{ address: host, family: literal }] : await (opts.lookup ?? systemLookup)(host)
  if (addresses.length === 0) throw new AddressError(`${host}: no address`)
  for (const a of addresses) {
    const loop = isLoopbackHost(a.address) || a.address === "::1"
    if (loop && opts.allowLocal && local) continue
    if (isPrivateAddress(a.address)) throw new AddressError(`${host} resolves to a private or reserved address (${a.address}); refused`)
  }
  return addresses[0]!
}

export interface PinnedResponse {
  status: number
  headers: Record<string, string>
  body: string
}

export interface PinnedRequest {
  method: "GET" | "POST"
  url: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
  allowLocal?: boolean
  lookup?: Lookup
  /** Response bytes kept; the rest is dropped. Default 64 KiB. */
  maxBytes?: number
}

/** One HTTP request to a checked, pinned address. No redirects. */
export async function pinnedRequest(req: PinnedRequest): Promise<PinnedResponse> {
  const url = new URL(req.url)
  const { address, family } = await resolveSafe(url, { allowLocal: req.allowLocal, lookup: req.lookup })
  const maxBytes = req.maxBytes ?? 64 * 1024
  const send = url.protocol === "https:" ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const r = send(
      url,
      {
        method: req.method,
        headers: { ...(req.body !== undefined ? { "content-length": String(Buffer.byteLength(req.body)) } : {}), ...req.headers },
        servername: isIP(url.hostname) ? undefined : url.hostname,
        lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => (o?.all ? cb(null, [{ address, family }]) : cb(null, address, family))) as never,
        timeout: req.timeoutMs ?? 10_000,
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on("data", (c: Buffer) => {
          if (size < maxBytes) chunks.push(c.subarray(0, maxBytes - size))
          size += c.length
        })
        res.on("end", () => {
          const headers: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") headers[k] = v
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8") })
        })
        res.on("error", reject)
      },
    )
    r.on("timeout", () => r.destroy(new Error(`timeout after ${req.timeoutMs ?? 10_000} ms`)))
    r.on("error", reject)
    if (req.body !== undefined) r.write(req.body)
    r.end()
  })
}
