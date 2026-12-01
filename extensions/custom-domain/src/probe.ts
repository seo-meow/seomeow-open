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
import { checkServerIdentity, type PeerCertificate } from "node:tls"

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
  authorized: boolean
  authorizationError?: string
}

function get(url: URL, domain: string, address: string, opts: ProbeOptions): Promise<Raw> {
  const timeout = opts.timeoutMs ?? 6000
  return new Promise((resolve, reject) => {
    const https = url.protocol === "https:"
    const port = url.port ? Number(url.port) : https ? 443 : 80
    const common = { host: address, port, path: "/api/v1/channel", method: "GET", headers: { host: domain, accept: "application/json", "user-agent": "SeoMeow-CustomDomain/0.1 (+https://seomeow.com)" }, timeout }
    const onResponse = (res: import("node:http").IncomingMessage) => {
      const socket = res.socket as TLSSocket
      const cert = https && typeof socket.getPeerCertificate === "function" ? socket.getPeerCertificate() : undefined
      const chunks: Buffer[] = []
      let size = 0
      res.on("data", (c: Buffer) => {
        size += c.length
        if (size <= 256 * 1024) chunks.push(c)
      })
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
          cert: cert && Object.keys(cert).length ? cert : undefined,
          authorized: https ? socket.authorized === true : true,
          authorizationError: https && socket.authorizationError ? String(socket.authorizationError) : undefined,
        }),
      )
      res.on("error", reject)
    }
    const req = https
      ? httpsRequest({ ...common, servername: domain, rejectUnauthorized: false, ...(opts.ca ? { ca: opts.ca } : {}) }, onResponse)
      : httpRequest(common, onResponse)
    req.on("timeout", () => req.destroy(new Error(`timeout after ${timeout} ms`)))
    req.on("error", reject)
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
      errors.push(`${address}: ${(e as Error).message}`)
      continue
    }
    const certificate = describe(raw.cert)
    const base = { domain, address, status: raw.status, certificate }
    if (origin.protocol === "https:") {
      if (raw.cert && /TRAEFIK DEFAULT CERT/i.test(certificate?.subject ?? "")) {
        return { ...base, outcome: "edge_default_cert", detail: `the edge at ${address} has no certificate for ${domain} (TRAEFIK DEFAULT CERT): the edge config is not in place yet` }
      }
      const mismatch = raw.cert ? checkServerIdentity(domain, raw.cert) : new Error("no certificate")
      if (mismatch || !raw.authorized) {
        return { ...base, outcome: "cert_mismatch", detail: `the certificate at ${address} is not valid for ${domain}: ${mismatch?.message ?? raw.authorizationError ?? "untrusted"} (subject ${certificate?.subject ?? "none"})` }
      }
    }
    if (raw.status !== 200) return { ...base, outcome: "http_error", detail: `GET /api/v1/channel on ${domain} answered ${raw.status}` }
    let baseLink = ""
    try {
      baseLink = String((JSON.parse(raw.body) as { baseLink?: unknown }).baseLink ?? "")
    } catch {
      return { ...base, outcome: "http_error", detail: `GET /api/v1/channel on ${domain} did not answer JSON` }
    }
    const got = baseLink.replace(/^https?:\/\//, "").replace(/\/+$/, "").toLowerCase()
    // After the backend learns custom domains, baseLink may become the domain itself.
    if (got !== target && got !== domain) return { ...base, outcome: "wrong_blog", detail: `${domain} serves ${got || "an unknown blog"}, expected ${target}` }
    return { ...base, outcome: "ok", detail: origin.protocol === "https:" ? `${domain} serves ${target} with a valid certificate` : `${domain} serves ${target} (plain HTTP to ${origin.host}: TLS is the edge's job)` }
  }
  return { outcome: "unreachable", domain, detail: errors.join("; ") || "no address" }
}
