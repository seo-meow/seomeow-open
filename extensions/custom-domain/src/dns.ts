/**
 * The DNS check: does the owner's domain point to this channel's blog, and did the owner of the
 * domain choose this very channel?
 *
 *   cname   blog.example.com  CNAME  <channel>.seomeow.com     routing and ownership in one record:
 *           the target names the channel, so nobody can bind a domain to a blog the DNS owner did not pick.
 *   a_txt   example.com  A  <the blog's addresses>  +  _seomeow-verify.example.com  TXT  "seomeow-domain-verification=<code>"
 *           for a zone apex, where a CNAME is impossible (RFC 1034, 3.6.2): the A/AAAA records route,
 *           the TXT code (made once per installation) proves the owner chose this channel.
 *
 * A CNAME to anything else fails, also when that target happens to resolve to the same addresses
 * (another channel's subdomain does: every blog shares the edge). Addresses inside Cloudflare's
 * ranges get a hint: the record is proxied (orange cloud) and must be "DNS only".
 */
import { Resolver } from "node:dns/promises"
import { BlockList, isIP } from "node:net"

import { looksLikeApex, sameName } from "./domain.js"

export const TXT_PREFIX = "_seomeow-verify."
export const TXT_VALUE_PREFIX = "seomeow-domain-verification="

/** The four lookups the check needs; `systemResolver` is node:dns, tests and the demo pass a stub. */
export interface DnsResolver {
  resolveCname(name: string): Promise<string[]>
  resolve4(name: string): Promise<string[]>
  resolve6(name: string): Promise<string[]>
  resolveTxt(name: string): Promise<string[][]>
}

/** node:dns, optionally against given servers (`8.8.8.8`, `127.0.0.1:5353`). */
export function systemResolver(servers?: string[], timeoutMs = 4000): DnsResolver {
  const r = new Resolver({ timeout: timeoutMs, tries: 2 })
  if (servers?.length) r.setServers(servers)
  return {
    resolveCname: (n) => r.resolveCname(n),
    resolve4: (n) => r.resolve4(n),
    resolve6: (n) => r.resolve6(n),
    resolveTxt: (n) => r.resolveTxt(n),
  }
}

const cloudflare = new BlockList()
// https://www.cloudflare.com/ips-v4 and ips-v6 (checked 2026-12-01).
for (const [net, prefix] of [
  ["173.245.48.0", 20], ["103.21.244.0", 22], ["103.22.200.0", 22], ["103.31.4.0", 22], ["141.101.64.0", 18], ["108.162.192.0", 18],
  ["190.93.240.0", 20], ["188.114.96.0", 20], ["197.234.240.0", 22], ["198.41.128.0", 17], ["162.158.0.0", 15], ["104.16.0.0", 13],
  ["104.24.0.0", 14], ["172.64.0.0", 13], ["131.0.72.0", 22],
] as const) cloudflare.addSubnet(net, prefix, "ipv4")
for (const [net, prefix] of [["2400:cb00::", 32], ["2606:4700::", 32], ["2803:f800::", 32], ["2405:b500::", 32], ["2405:8100::", 32], ["2a06:98c0::", 29], ["2c0f:f248::", 32]] as const) {
  cloudflare.addSubnet(net, prefix, "ipv6")
}

export function isCloudflareAddress(address: string): boolean {
  const family = isIP(address)
  return family === 4 ? cloudflare.check(address, "ipv4") : family === 6 ? cloudflare.check(address, "ipv6") : false
}

export type DnsMethod = "cname" | "a_txt"

export interface DnsCheck {
  ok: boolean
  domain: string
  /** The blog host the domain must point to. */
  target: string
  method?: DnsMethod
  found: { cname: string[]; a: string[]; aaaa: string[]; txt: string[]; targetA: string[]; targetAaaa: string[] }
  /** The exact records that would pass, for the owner to copy. */
  expected: { cname: string; txt: string }
  /** Why it failed, in order; empty when ok. */
  problems: string[]
  hints: string[]
}

const NOT_FOUND = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN", "ENONAME"])

async function soft<T>(p: Promise<T[]>): Promise<{ values: T[]; error?: string }> {
  try {
    return { values: await p }
  } catch (e) {
    const code = (e as { code?: string }).code ?? ""
    return NOT_FOUND.has(code) ? { values: [] } : { values: [], error: `${code || (e as Error).message}` }
  }
}

export function expectedRecords(domain: string, target: string, token: string): { cname: string; txt: string } {
  return {
    cname: `${domain}.  CNAME  ${target}.`,
    txt: `${TXT_PREFIX}${domain}.  TXT  "${TXT_VALUE_PREFIX}${token}"`,
  }
}

export async function checkDns(domain: string, target: string, token: string, resolver: DnsResolver): Promise<DnsCheck> {
  const [cname, a, aaaa, txt, targetA, targetAaaa] = await Promise.all([
    soft(resolver.resolveCname(domain)),
    soft(resolver.resolve4(domain)),
    soft(resolver.resolve6(domain)),
    soft(resolver.resolveTxt(`${TXT_PREFIX}${domain}`)),
    soft(resolver.resolve4(target)),
    soft(resolver.resolve6(target)),
  ])
  const found = {
    cname: cname.values.map((c) => c.toLowerCase().replace(/\.$/, "")),
    a: a.values,
    aaaa: aaaa.values,
    txt: txt.values.map((r) => r.join("")),
    targetA: targetA.values,
    targetAaaa: targetAaaa.values,
  }
  const expected = expectedRecords(domain, target, token)
  const problems: string[] = []
  const hints: string[] = []
  const base = { domain, target, found, expected, problems, hints }
  const lookupErrors = [...new Set([cname, a, aaaa].map((r) => r.error).filter(Boolean))]

  if (found.cname.some((c) => sameName(c, target))) return { ...base, ok: true, method: "cname" }

  if (found.cname.length) {
    const other = found.cname[0]!
    problems.push(`${domain} has a CNAME to ${other}, expected exactly ${target}`)
    if (other.endsWith(".seomeow.com")) hints.push(`${other} is another SeoMeow blog: a domain can point to one channel only`)
    return { ...base, ok: false }
  }

  const addresses = [...found.a, ...found.aaaa]
  if (!addresses.length) {
    problems.push(lookupErrors.length ? `DNS lookup for ${domain} failed (${lookupErrors.join(", ")}); try again in a few minutes` : `${domain} has no CNAME, A or AAAA record yet`)
    hints.push(looksLikeApex(domain) ? `For a root domain: A/AAAA records equal to ${target}'s addresses plus the TXT record (or use a subdomain like blog.${domain} with a CNAME)` : `Add the CNAME record; DNS changes can take up to an hour to be seen`)
    return { ...base, ok: false }
  }

  if (addresses.some(isCloudflareAddress)) {
    problems.push(`${domain} resolves to Cloudflare's proxy (${addresses.filter(isCloudflareAddress).join(", ")}), not to the blog`)
    hints.push(`In Cloudflare, switch the record to "DNS only" (grey cloud): the certificate is issued by SeoMeow's edge, which the proxy hides`)
    return { ...base, ok: false }
  }

  const blogAddresses = new Set([...found.targetA, ...found.targetAaaa])
  const foreign = addresses.filter((x) => !blogAddresses.has(x))
  if (!blogAddresses.size) {
    problems.push(`could not resolve ${target} to compare addresses`)
    return { ...base, ok: false }
  }
  if (foreign.length) {
    problems.push(`${domain} resolves to ${foreign.join(", ")}, which is not ${target} (${[...blogAddresses].join(", ")})`)
    hints.push(looksLikeApex(domain) ? `Point the A/AAAA records of ${domain} to ${[...blogAddresses].join(", ")}, or use blog.${domain} with a CNAME` : `Replace the A/AAAA records with a CNAME to ${target}`)
    return { ...base, ok: false }
  }
  // Routed by addresses (an apex, or a flattened CNAME): every blog shares them, so only the TXT code names the channel.
  if (!found.txt.includes(`${TXT_VALUE_PREFIX}${token}`)) {
    problems.push(found.txt.length ? `the TXT record at ${TXT_PREFIX}${domain} has another value: ${found.txt.join(" | ")}` : `${domain} points to the blog's addresses, but there is no TXT record at ${TXT_PREFIX}${domain} naming this channel`)
    hints.push("Addresses are shared by every SeoMeow blog, so with A/AAAA records the TXT code is what proves the domain was given to this channel")
    return { ...base, ok: false }
  }
  hints.push(`A/AAAA records follow the edge's current addresses (${[...blogAddresses].join(", ")}); if the SeoMeow team changes them the domain stops working. A CNAME or ALIAS does not have this problem`)
  return { ...base, ok: true, method: "a_txt" }
}
