/**
 * `fetch` that survives a dead address (the same wrapper as extensions/comments/src/net.ts). Node's fetch connects only to the first address DNS
 * returns; on 2026-12-01 the blogs' host had two A records and one of them (201.34.131.55) did
 * not answer from some networks, so every request failed there while curl (which tries the next
 * address) worked. This wrapper tries the global fetch first and, when the connection itself
 * fails, repeats a GET over node:https against each resolved address in turn (TLS still checks
 * the real host name).
 */
import { lookup } from "node:dns/promises"
import { request } from "node:https"

import { AddressError, type Lookup, resolveSafe } from "./net.js"

const CONNECT_ERRORS = new Set(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET"])

function isConnectError(e: unknown): boolean {
  const cause = (e as { cause?: { code?: string } } | undefined)?.cause
  return !!cause?.code && CONNECT_ERRORS.has(cause.code)
}

function getVia(url: URL, address: string, family: number, headers: Record<string, string>, timeoutMs: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        headers,
        servername: url.hostname,
        // Node calls lookup with { all: true } when it may try several addresses (autoSelectFamily).
        lookup: ((_host: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) =>
          opts?.all ? cb(null, [{ address, family }]) : cb(null, address, family)) as never,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (c: Buffer) => chunks.push(c))
        res.on("end", () => {
          const h = new Headers()
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") h.set(k, v)
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 502, headers: h }))
        })
        res.on("error", reject)
      },
    )
    req.on("timeout", () => req.destroy(new Error(`connect timeout to ${address}`)))
    req.on("error", reject)
    req.end()
  })
}

export function resilientFetch(base: typeof fetch = fetch, timeoutMs = 8000): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      return await base(input, init)
    } catch (e) {
      const method = (init?.method ?? "GET").toUpperCase()
      const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url)
      if (method !== "GET" || url.protocol !== "https:" || !isConnectError(e)) throw e
      const headers: Record<string, string> = {}
      new Headers(init?.headers).forEach((v, k) => (headers[k] = v))
      const addresses = await lookup(url.hostname, { all: true })
      let last: unknown = e
      for (const { address, family } of addresses.slice(1).concat(addresses.slice(0, 1))) {
        try {
          return await getVia(url, address, family, headers, timeoutMs)
        } catch (err) {
          last = err
        }
      }
      throw last
    }
  }) as typeof fetch
}

/**
 * The blog host comes from `--blog`, so the service checks it like any other outgoing address:
 * https only, every resolved address public (loopback only with `allowLocal`), and no redirects
 * (the public API answers directly). The address is checked before each request, not pinned: the
 * person running the service chose this host, unlike a webhook_url typed by a channel owner.
 */
export function guardedFetch(base: typeof fetch, opts: { allowLocal?: boolean; lookup?: Lookup } = {}): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url)
    try {
      await resolveSafe(url, opts)
    } catch (e) {
      if (e instanceof AddressError) throw new Error(`blog address refused: ${e.message}`)
      throw e
    }
    return base(input, { ...init, redirect: "error" })
  }) as typeof fetch
}
