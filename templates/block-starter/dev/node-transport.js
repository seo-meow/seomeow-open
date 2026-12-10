/**
 * Node transport for safeFetch with DNS pinning: the host name is resolved once, inside the
 * connection's own lookup, and the connection is refused when any resolved address is private,
 * loopback, link-local, CGNAT or metadata. Checking at connect time leaves no gap for DNS
 * rebinding between "check" and "connect". Used by the local dev server; in StackBlitz (no raw
 * sockets) and in Workers the host allowlist of safeFetch is the guard.
 */
import { lookup as dnsLookup } from "node:dns"
import { request as httpsRequest } from "node:https"
import { Readable } from "node:stream"
import { SafeFetchError, isPrivateAddress } from "../src/lib/safe-fetch.js"

/** A lookup() for net/tls that refuses private addresses. Exported for the tests. */
export function guardedLookup(lookupImpl = dnsLookup) {
  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback
    lookupImpl(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) return cb(error)
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options?.family ?? 4 }]
      if (!list.length) return cb(new SafeFetchError(`no address for ${hostname}`, "dns"))
      const bad = list.find((a) => isPrivateAddress(a.address))
      if (bad) return cb(new SafeFetchError(`${hostname} resolves to a private address`, "blocked"))
      const wantsAll = typeof options === "object" && options?.all
      if (wantsAll) return cb(null, list)
      return cb(null, list[0].address, list[0].family)
    })
  }
}

/** fetch-compatible GET over node:https with guardedLookup. Never follows redirects itself. */
export function nodeGuardedFetch({ lookupImpl } = {}) {
  const lookup = guardedLookup(lookupImpl)
  return (url, init = {}) =>
    new Promise((resolve, reject) => {
      const req = httpsRequest(url, { method: "GET", headers: init.headers, lookup, signal: init.signal }, (res) => {
        const headers = new Headers()
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) v.forEach((x) => headers.append(k, x))
          else if (v !== undefined) headers.set(k, String(v))
        }
        const status = res.statusCode ?? 502
        const body = status === 204 || status === 304 ? null : Readable.toWeb(res)
        resolve(new Response(body, { status, headers }))
      })
      req.on("error", reject)
      req.end()
    })
}

const UNSUPPORTED = /ENOTSUP|ENOSYS|ERR_NOT_IMPLEMENTED|ERR_METHOD_NOT_IMPLEMENTED|not implemented|not supported/i

/**
 * The fetch the dev server should use here: pinned DNS in Node; global fetch in WebContainers
 * (StackBlitz), or when this runtime cannot do raw https with a custom lookup. A refusal by the
 * guard itself never falls back. The host allowlist of safeFetch applies in every case.
 */
export function devFetch({ guarded = nodeGuardedFetch(), fallback = globalThis.fetch?.bind(globalThis), webcontainer = Boolean(process.versions?.webcontainer) } = {}) {
  if (webcontainer || process.env.SEOMEOW_DEV_FETCH === "global") return fallback
  let useFallback = false
  return async (url, init) => {
    if (useFallback) return fallback(url, init)
    try {
      return await guarded(url, init)
    } catch (error) {
      if (error instanceof SafeFetchError || init?.signal?.aborted) throw error
      if (!UNSUPPORTED.test(`${error?.code ?? ""} ${error?.message ?? ""}`)) throw error
      useFallback = true
      return fallback(url, init)
    }
  }
}
