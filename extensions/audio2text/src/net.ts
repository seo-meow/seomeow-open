/**
 * `fetch` that survives a dead address (the same wrapper as extensions/translate/src/net.ts). Node's fetch
 * connects only to the first address DNS returns; on 2026-12-01 the blogs' host had two A records and one of them did
 * not answer from some networks, so every request failed there while curl (which tries the next
 * address) worked. This wrapper tries the global fetch first and, when the connection itself
 * fails, repeats a GET over node:https against each resolved address in turn (TLS still checks
 * the real host name).
 */
import { channelBaseUrl } from "@seomeow/sdk"
import { lookup } from "node:dns/promises"
import { request } from "node:https"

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

export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase()
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h)
}

/**
 * The blog address: https only (http only on 127.0.0.1 for a local mock of the API). A channel
 * username (`Alexandr_Palchikov`, `@alexandr_palchikov`) or a t.me link is that channel's SeoMeow
 * blog, as the SDK's `channelBaseUrl` builds it; a host or URL is taken as given.
 */
export function checkBlogUrl(raw: string): string {
  let u: URL
  const t = raw.trim()
  const telegram = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i.test(t)
  const bareName = !/^https?:\/\//i.test(t) && !t.includes(".") && !isLoopbackHost(t.split(":")[0] ?? "")
  const host = telegram || bareName ? safeChannelBase(t) : t
  try {
    u = new URL(/^https?:\/\//i.test(host) ? host : `https://${host}`)
  } catch {
    throw new Error(`not a blog address: ${raw}`)
  }
  if (u.username || u.password) throw new Error("the blog address must not hold a user or password")
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopbackHost(u.hostname))) throw new Error(`the blog address must be https: ${raw}`)
  return u.origin
}

function safeChannelBase(name: string): string {
  try {
    return channelBaseUrl(name)
  } catch {
    throw new Error(`not a blog address: ${name}`)
  }
}
