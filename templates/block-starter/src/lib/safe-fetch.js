/**
 * SSRF-safe fetch for the block service. Runs in Cloudflare Workers, Vercel functions and Node.
 *
 * Rules (RFC 0002, S4):
 * - https only, default port only, no user:password in the URL;
 * - the host must be on the allowlist: channel blogs `*.seomeow.com` plus hosts the operator
 *   adds (SEOMEOW_ALLOWED_HOSTS). An address typed by a visitor never becomes a fetch target;
 * - IP literals in private, loopback, link-local, CGNAT, metadata, multicast and reserved ranges
 *   are refused even if someone puts them on the allowlist;
 * - redirects are followed by hand, at most 3, and every Location passes the same checks;
 * - a time limit and a size limit on the body.
 * Node adds DNS pinning on top (dev/node-transport.js): the name is resolved once and every
 * resolved address is checked at connect time.
 */

export class SafeFetchError extends Error {
  constructor(message, code = "blocked") {
    super(message)
    this.name = "SafeFetchError"
    this.code = code
  }
}

export const DEFAULT_ALLOWED_SUFFIXES = Object.freeze([".seomeow.com"])
export const DEFAULT_TIMEOUT_MS = 5000
export const DEFAULT_MAX_BYTES = 1_000_000
export const MAX_REDIRECTS = 3

const BLOCKED_NAMES = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/i

function ipv4ToInt(ip) {
  const parts = ip.split(".")
  if (parts.length !== 4) return null
  let n = 0
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const v = Number(p)
    if (v > 255) return null
    n = n * 256 + v
  }
  return n
}

const V4_BLOCKED = [
  ["0.0.0.0", 8], // this network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
].map(([base, bits]) => [ipv4ToInt(base), bits])

function isBlockedV4(ip) {
  const n = ipv4ToInt(ip)
  if (n === null) return true
  return V4_BLOCKED.some(([base, bits]) => {
    const size = 2 ** (32 - bits)
    return n >= base && n < base + size
  })
}

/** Expands an IPv6 address to 8 groups of numbers; null when it is not one. */
function expandV6(ip) {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, "")
  const zone = s.indexOf("%")
  if (zone >= 0) s = s.slice(0, zone)
  let tail = []
  const v4 = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (v4) {
    const n = ipv4ToInt(v4[1])
    if (n === null) return null
    tail = [Math.floor(n / 65536), n % 65536]
    s = s.slice(0, -v4[1].length) + "0:0"
  }
  const halves = s.split("::")
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(":") : []
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 && missing !== 0) return null
  if (halves.length === 2 && missing < 1) return null
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest]
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  const nums = groups.map((g) => parseInt(g, 16))
  if (tail.length) nums.splice(6, 2, ...tail)
  return nums
}

function v4FromGroups(hi, lo) {
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".")
}

function isBlockedV6(ip) {
  const g = expandV6(ip)
  if (!g) return true
  const zeroPrefix = (n) => g.slice(0, n).every((x) => x === 0)
  if (g.every((x) => x === 0)) return true // ::
  if (zeroPrefix(7) && g[7] === 1) return true // ::1
  if (zeroPrefix(5) && g[5] === 0xffff) return isBlockedV4(v4FromGroups(g[6], g[7])) // ::ffff:a.b.c.d
  if (zeroPrefix(6)) return true // ::a.b.c.d (deprecated compatible)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isBlockedV4(v4FromGroups(g[6], g[7])) // NAT64
  if (g[0] === 0x2002) return isBlockedV4(v4FromGroups(g[1], g[2])) // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7 unique local (incl. fd00:ec2::254)
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return true // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return true // discard-only
  if (g[0] === 0x2001 && g[1] < 0x0200) return true // 2001::/23 IETF protocol assignments (Teredo etc.)
  return false
}

export function isIpLiteral(host) {
  const h = host.replace(/^\[|\]$/g, "")
  return ipv4ToInt(h) !== null || h.includes(":")
}

/** True for any address a server-side fetch must never reach. Unknown formats count as blocked. */
export function isPrivateAddress(ip) {
  const h = String(ip).replace(/^\[|\]$/g, "")
  if (ipv4ToInt(h) !== null) return isBlockedV4(h)
  if (h.includes(":")) return isBlockedV6(h)
  return true
}

function hostAllowed(host, { allowHosts = [], allowSuffixes = DEFAULT_ALLOWED_SUFFIXES }) {
  if (allowHosts.some((h) => h.toLowerCase() === host)) return true
  return allowSuffixes.some((suffix) => {
    const s = suffix.toLowerCase()
    return host.endsWith(s) && host.length > s.length && !host.slice(0, -s.length).includes("..")
  })
}

/**
 * Checks a URL before any request. Returns the parsed URL or throws SafeFetchError.
 * @param {string | URL} input
 * @param {{ allowHosts?: string[], allowSuffixes?: string[] }} [policy]
 */
export function checkUrl(input, policy = {}) {
  let url
  try {
    url = new URL(String(input))
  } catch {
    throw new SafeFetchError("not a valid URL", "invalid")
  }
  if (url.protocol !== "https:") throw new SafeFetchError("only https URLs are allowed")
  if (url.username || url.password) throw new SafeFetchError("credentials in URLs are not allowed")
  if (url.port && url.port !== "443") throw new SafeFetchError("only the default https port is allowed")
  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  if (!host) throw new SafeFetchError("empty host")
  if (isIpLiteral(host)) {
    if (isPrivateAddress(host)) throw new SafeFetchError("private, loopback, link-local or reserved address")
    if (!(policy.allowHosts ?? []).includes(host)) throw new SafeFetchError("IP addresses are not on the allowlist")
    return url
  }
  if (!host.includes(".") || BLOCKED_NAMES.test(host)) throw new SafeFetchError("local host names are not allowed")
  if (!hostAllowed(host, policy)) throw new SafeFetchError(`host ${host} is not on the allowlist`)
  return url
}

async function readLimited(response, maxBytes, controller) {
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > maxBytes) {
    controller.abort()
    throw new SafeFetchError(`response larger than ${maxBytes} bytes`, "too_large")
  }
  if (!response.body) return ""
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      controller.abort()
      await reader.cancel().catch(() => {})
      throw new SafeFetchError(`response larger than ${maxBytes} bytes`, "too_large")
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let offset = 0
  for (const c of chunks) {
    all.set(c, offset)
    offset += c.byteLength
  }
  return new TextDecoder().decode(all)
}

/**
 * GET with all the checks above. Resolves to { status, url, headers, text }.
 * @param {string} input
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, maxBytes?: number, allowHosts?: string[],
 *           allowSuffixes?: string[], accept?: string }} [options]
 */
export async function safeFetch(input, options = {}) {
  const doFetch = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let url = checkUrl(input, options)
    for (let hop = 0; ; hop++) {
      let response
      try {
        response = await doFetch(url.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { accept: options.accept ?? "application/json" },
        })
      } catch (error) {
        if (controller.signal.aborted) throw new SafeFetchError(`timed out after ${timeoutMs} ms`, "timeout")
        if (error instanceof SafeFetchError) throw error
        throw new SafeFetchError(`request failed: ${error instanceof Error ? error.message : String(error)}`, "network")
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location")
        await response.body?.cancel().catch(() => {})
        if (!location) throw new SafeFetchError("redirect without Location", "redirect")
        if (hop + 1 > MAX_REDIRECTS) throw new SafeFetchError("too many redirects", "redirect")
        url = checkUrl(new URL(location, url), options)
        continue
      }
      const text = await readLimited(response, maxBytes, controller)
      return { status: response.status, url: url.toString(), headers: response.headers, text }
    }
  } catch (error) {
    if (controller.signal.aborted && !(error instanceof SafeFetchError)) {
      throw new SafeFetchError(`timed out after ${timeoutMs} ms`, "timeout")
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}
