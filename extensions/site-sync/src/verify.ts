/**
 * Domain ownership check, required before canonical or redirect to the owner's site:
 *
 *   dns_txt   TXT record at _seomeow-verify.<host> with the value seomeow-site-verification=<code>
 *   meta_tag  <meta name="seomeow-site-verification" content="<code>"> on https://<host>/
 *
 * The code is random, made once per installation and published by the owner, so it is not a
 * secret. The home page is fetched through the SSRF guard (src/net.ts); up to 3 redirects are
 * followed, only within the same host.
 */
import { randomBytes } from "node:crypto"
import { resolveTxt as dnsResolveTxt } from "node:dns/promises"

import { type Lookup, pinnedRequest, type PinnedResponse } from "./net.js"
import type { Installation } from "./state.js"
import type { VerificationMethod } from "./types.js"

export const TXT_PREFIX = "_seomeow-verify."
export const META_NAME = "seomeow-site-verification"

export interface VerifyDeps {
  resolveTxt?: (name: string) => Promise<string[][]>
  get?: (url: string) => Promise<PinnedResponse>
  lookup?: Lookup
  allowLocal?: boolean
  now?: () => number
}

export interface VerifyResult {
  ok: boolean
  host: string
  method: VerificationMethod
  /** What the owner has to publish. */
  expected: string
  found: string[]
  error?: string
}

export function newToken(): string {
  return randomBytes(16).toString("hex")
}

export function instructions(host: string, token: string): { dns_txt: string; meta_tag: string } {
  return {
    dns_txt: `${TXT_PREFIX}${host}  TXT  "${META_NAME}=${token}"`,
    meta_tag: `<meta name="${META_NAME}" content="${token}"> in the <head> of https://${host}/`,
  }
}

/** All `content` values of `<meta name="seomeow-site-verification">` tags, in any attribute order. */
export function metaTokens(html: string): string[] {
  const out: string[] = []
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)
    const n = attr("name")
    const name = n ? (n[1] ?? n[2] ?? n[3] ?? "") : ""
    if (name.toLowerCase() !== META_NAME) continue
    const c = attr("content")
    if (c) out.push((c[1] ?? c[2] ?? c[3] ?? "").trim())
  }
  return out
}

export async function checkOwnership(host: string, token: string, method: VerificationMethod, deps: VerifyDeps = {}): Promise<VerifyResult> {
  const h = host.toLowerCase().replace(/\.$/, "")
  if (!/^[a-z0-9.-]+(:\d+)?$/.test(h)) return { ok: false, host: h, method, expected: token, found: [], error: "not a host name" }
  if (method === "dns_txt") {
    const name = `${TXT_PREFIX}${h.replace(/:\d+$/, "")}`
    try {
      const records = await (deps.resolveTxt ?? dnsResolveTxt)(name)
      const found = records.map((r) => r.join(""))
      return { ok: found.includes(`${META_NAME}=${token}`), host: h, method, expected: `${META_NAME}=${token}`, found }
    } catch (e) {
      const code = (e as { code?: string }).code
      return { ok: false, host: h, method, expected: `${META_NAME}=${token}`, found: [], error: code === "ENOTFOUND" || code === "ENODATA" ? `no TXT record at ${name}` : (e as Error).message }
    }
  }
  const scheme = deps.allowLocal && /^(localhost|127\.)/.test(h) ? "http" : "https"
  let url = `${scheme}://${h}/`
  const get = deps.get ?? ((u: string) => pinnedRequest({ method: "GET", url: u, headers: { accept: "text/html", "user-agent": "SeoMeow-SiteSync/0.1 (+https://seomeow.com)" }, allowLocal: deps.allowLocal, lookup: deps.lookup, maxBytes: 512 * 1024 }))
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const res = await get(url)
      if (res.status >= 300 && res.status < 400 && res.headers.location) {
        const next = new URL(res.headers.location, url)
        if (next.host !== h) return { ok: false, host: h, method, expected: token, found: [], error: `the home page redirects to another host (${next.host}); put the tag on https://${h}/ itself` }
        url = next.toString()
        continue
      }
      if (res.status !== 200) return { ok: false, host: h, method, expected: token, found: [], error: `the home page answered ${res.status}` }
      const found = metaTokens(res.body)
      return { ok: found.includes(token), host: h, method, expected: token, found }
    }
    return { ok: false, host: h, method, expected: token, found: [], error: "too many redirects" }
  } catch (e) {
    return { ok: false, host: h, method, expected: token, found: [], error: (e as Error).message }
  }
}

/** The installation's code (made on first use) and the host from `site_url`. */
export function tokenFor(installation: Installation): { token: string; host: string | null } {
  let v = installation.verification()
  if (!v) {
    v = { token: newToken() }
    installation.setVerification(v)
  }
  const site = installation.settings().site_url
  return { token: v.token, host: site ? new URL(site).host : null }
}

/** Runs the check for `site_url` and stores the result (a pass with its date, or no pass). */
export async function verifyInstallation(installation: Installation, method: VerificationMethod | undefined, deps: VerifyDeps = {}): Promise<VerifyResult> {
  const { token, host } = tokenFor(installation)
  if (!host) throw new Error("site_url is not set: npm run cli -- set site_url https://example.com")
  const m = method ?? installation.settings().ownership_verification ?? "dns_txt"
  const result = await checkOwnership(host, token, m, { allowLocal: installation.options.allowLocal, ...deps })
  // A failed re-check withdraws an earlier pass: the record or tag was removed, or the site changed hands.
  installation.setVerification(result.ok ? { token, host, method: m, verifiedAt: new Date((deps.now ?? Date.now)()).toISOString() } : { token })
  return result
}
