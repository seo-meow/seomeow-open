/**
 * The HTTPS probe: does SeoMeow's edge already serve the blog on the custom domain?
 *
 * It connects to the blog's own addresses (those of <channel>.seomeow.com, never whatever the
 * custom domain resolves to, so the probe cannot be pointed at an internal host), sends the custom
 * domain as TLS SNI and as Host, and asks for /api/v1/channel. Outcomes:
 *
 *   ok                 a valid certificate for the domain and the channel's own JSON
 *   edge_default_cert  the edge has no certificate for the domain (Traefik answers "TRAEFIK DEFAULT CERT"):
 *                      the team has not put the edge config in place yet
 *   cert_mismatch      some other certificate (for example *.seomeow.com)
 *   wrong_blog         a valid answer, but for another channel
 *   http_error         a valid certificate, but no channel JSON (404 from an edge without the route)
 *   unreachable        no address answered
 */
import { lookup } from "node:dns/promises"
import { request as httpRequest } from "node:http"
import { request as httpsRequest } from "node:https"
import type { TLSSocket } from "node:tls"
import type { PeerCertificate } from "node:tls"

import type { ProbeOutcome } from "./state.js"

export interface ProbeResult {
  outcome: ProbeOutcome
  domain: string
  detail: string
  address?: string
  status?: number
  certificate?: { subject: string; issuer: string; validTo: string; altNames: string }
}

export interface ProbeOptions {
  /** Instead of the blog's addresses: `https://127.0.0.1:8443` (a local Caddy) or `http://127.0.0.1:8088` (the local proxy). */
  origin?: string
  /** Extra trusted CA in PEM (a local Caddy's internal root). */
  ca?: string
  timeoutMs?: number
  lookupAll?: (host: string) => Promise<{ address: string; family: number }[]>
}

interface Raw {
  status: number
  body: string
  cert?: PeerCertificate
}

/**
 * The TLS handshake was refused because the certificate did not verify (untrusted chain, expired,
 * or not issued for the domain). Node checks the chain and the name itself: the probe never turns
 * verification off. `cert` is the peer certificate seen during the refused handshake, kept only to
 * say which certificate it was (for example Traefik's default); nothing is sent over that connection.
 */
class TlsRejected extends Error {
  constructor(
    readonly reason: string,
    readonly cert: PeerCertificate | undefined,
  ) {
    super(reason)
  }
}

function get(url: URL, domain: string, address: string, opts: ProbeOptions): Promise<Raw> {
  const timeout = opts.timeoutMs ?? 6000
  return new Promise((resolve, reject) => {
    const https = url.protocol === "https:"
    const port = url.port ? Number(url.port) : https ? 443 : 80
    const common = { host: address, port, path: "/api/v1/channel", method: "GET", headers: { host: domain, accept: "application/json", "user-agent": "SeoMeow-CustomDomain/0.1 (+https://seomeow.com)" }, timeout, agent: false as const }
    const onResponse = (res: import("node:http").IncomingMessage) => {
      const socket = res.socket as TLSSocket
      const peer = https && typeof socket.getPeerCertificate === "function" ? socket.getPeerCertificate() : undefined
      const cert = peer && Object.keys(peer).length ? peer : undefined
      const chunks: Buffer[] = []
      let size = 0
      res.on("data", (c: Buffer) => {
        size += c.length
        if (size <= 256 * 1024) chunks.push(c)
      })
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8"), cert }))
      res.on("error", reject)
    }
    // Certificate verification stays on (Node's default): the chain against the system roots, or
    // against `ca` alone when given, and the name against `servername` (the custom domain).
    const req = https ? httpsRequest({ ...common, servername: domain, ...(opts.ca ? { ca: opts.ca } : {}) }, onResponse) : httpRequest(common, onResponse)
    let seen: PeerCertificate | undefined
    if (https) {
      req.on("socket", (socket) => {
        // "secure" fires when the handshake is done and before Node verifies the certificate and
        // drops a bad connection; reading the certificate here only labels the refusal.
        ;(socket as TLSSocket).prependOnceListener("secure", () => {
          try {
            const c = (socket as TLSSocket).getPeerCertificate()
            seen = c && Object.keys(c).length ? c : undefined
          } catch {
            seen = undefined
          }
        })
      })
    }
    req.on("timeout", () => req.destroy(new Error(`timeout after ${timeout} ms`)))
    req.on("error", (e: Error & { code?: string; cert?: PeerCertificate }) => {
      const socket = req.socket as TLSSocket | null
      if (https && socket && socket.authorized === false && socket.authorizationError) {
        return reject(new TlsRejected(`${String(socket.authorizationError)}: ${e.message}`, e.cert ?? seen))
      }
      reject(e)
    })
    req.end()
  })
}

function describe(cert: PeerCertificate | undefined): ProbeResult["certificate"] {
  if (!cert) return undefined
  const name = (o: unknown) => (o && typeof o === "object" ? Object.entries(o as Record<string, unknown>).map(([k, v]) => `${k}=${String(v)}`).join(", ") : "")
  return { subject: name(cert.subject), issuer: name(cert.issuer), validTo: cert.valid_to, altNames: cert.subjectaltname ?? "" }
}

export async function probeDomain(domain: string, target: string, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const origin = new URL(opts.origin ?? `https://${target}`)
  const host = origin.hostname.replace(/^\[|\]$/g, "")
  let addresses: { address: string }[]
  try {
    addresses = opts.origin ? [{ address: host }] : await (opts.lookupAll ?? ((h: string) => lookup(h, { all: true })))(host)
  } catch (e) {
    return { outcome: "unreachable", domain, detail: `cannot resolve ${host}: ${(e as Error).message}` }
  }
  const errors: string[] = []
  for (const { address } of addresses) {
    let raw: Raw
    try {
      raw = await get(origin, domain, address, opts)
    } catch (e) {
      if (e instanceof TlsRejected) {
        const certificate = describe(e.cert)
        const base = { domain, address, certificate }
        if (/TRAEFIK DEFAULT CERT/i.test(certificate?.subject ?? "")) {
          return { ...base, outcome: "edge_default_cert", detail: `the edge at ${address} has no certificate for ${domain} (TRAEFIK DEFAULT CERT): the edge config is not in place yet` }
        }
        return { ...base, outcome: "cert_mismatch", detail: `the certificate at ${address} is not valid for ${domain}: ${e.reason} (subject ${certificate?.subject ?? "none"})` }
      }
      errors.push(`${address}: ${(e as Error).message}`)
      continue
    }
    const base = { domain, address, status: raw.status, certificate: describe(raw.cert) }
    if (raw.status !== 200) return { ...base, outcome: "http_error", detail: `GET /api/v1/channel on ${domain} answered ${raw.status}` }
    let baseLink = ""
    try {
      baseLink = String((JSON.parse(raw.body) as { baseLink?: unknown }).baseLink ?? "")
    } catch {
      return { ...base, outcome: "http_error", detail: `GET /api/v1/channel on ${domain} did not answer JSON` }
    }
    let got = baseLink.replace(/^https?:\/\//, "").toLowerCase()
    while (got.endsWith("/")) got = got.slice(0, -1)
    // After the backend learns custom domains, baseLink may become the domain itself.
    if (got !== target && got !== domain) return { ...base, outcome: "wrong_blog", detail: `${domain} serves ${got || "an unknown blog"}, expected ${target}` }
    return { ...base, outcome: "ok", detail: origin.protocol === "https:" ? `${domain} serves ${target} with a valid certificate` : `${domain} serves ${target} (plain HTTP to ${origin.host}: TLS is the edge's job)` }
  }
  return { outcome: "unreachable", domain, detail: errors.join("; ") || "no address" }
}
