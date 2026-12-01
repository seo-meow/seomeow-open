/**
 * Delivers one webhook event to the owner's site.
 *
 * Body: the `post.changed` event as JSON. Headers:
 *   X-SeoMeow-Signature: t=<unix>,v1=<hex>   HMAC-SHA256(secret, "<t>.<raw body>"), as `verifyWebhookSignature` in @seomeow/sdk
 *   X-SeoMeow-Event: post.changed
 *   X-SeoMeow-Event-Id / Idempotency-Key     the same for every attempt and every rerun of the same post version
 *   X-SeoMeow-Delivery-Attempt: 1..N
 *
 * Retries: network errors, timeouts, 408, 425, 429 and 5xx, with growing pauses (default 0 s, 2 s,
 * 10 s, 60 s, 300 s). Any other 4xx is final (the receiver said no: bad signature, bad body).
 * Each attempt is re-signed with a fresh timestamp. A 2xx with {"duplicate": true} means the site
 * already had this event. A 2xx with {"url": "..."} gives the page address on the site.
 */
import { signWebhookPayload } from "@seomeow/sdk"

import { AddressError, type Lookup, pinnedRequest, type PinnedResponse } from "./net.js"
import type { DeliveryLogEntry, PostChangedEvent } from "./types.js"

export const USER_AGENT = "SeoMeow-SiteSync/0.1 (+https://seomeow.com)"
export const DEFAULT_BACKOFF_MS = [0, 2_000, 10_000, 60_000, 300_000]

export interface DeliverOptions {
  target: string
  secret: string
  backoffMs?: number[]
  timeoutMs?: number
  allowLocal?: boolean
  lookup?: Lookup
  /** Test seam: replaces the HTTP call. */
  send?: (req: { url: string; headers: Record<string, string>; body: string }) => Promise<PinnedResponse>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  log?: (entry: DeliveryLogEntry) => void
}

export interface DeliverResult {
  ok: boolean
  duplicate: boolean
  attempts: number
  status?: number
  siteUrl?: string
  error?: string
}

const RETRY_STATUS = new Set([408, 425, 429])

function siteUrlFrom(body: string): { url?: string; duplicate: boolean } {
  try {
    const data = JSON.parse(body) as { url?: unknown; duplicate?: unknown }
    const url = typeof data.url === "string" && /^https?:\/\//.test(data.url) ? data.url : undefined
    return { url, duplicate: data.duplicate === true }
  } catch {
    return { duplicate: false }
  }
}

export async function deliver(event: PostChangedEvent, opts: DeliverOptions): Promise<DeliverResult> {
  const body = JSON.stringify(event)
  const backoff = opts.backoffMs ?? DEFAULT_BACKOFF_MS
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = opts.now ?? (() => Date.now())
  const send =
    opts.send ??
    ((r: { url: string; headers: Record<string, string>; body: string }) =>
      pinnedRequest({ method: "POST", url: r.url, headers: r.headers, body: r.body, timeoutMs: opts.timeoutMs, allowLocal: opts.allowLocal, lookup: opts.lookup }))
  const base = { eventId: event.id, slug: event.data.slug, action: event.data.action, target: new URL(opts.target).origin }
  let last: DeliverResult = { ok: false, duplicate: false, attempts: 0 }

  for (let attempt = 1; attempt <= backoff.length; attempt++) {
    if (backoff[attempt - 1]! > 0) await sleep(backoff[attempt - 1]!)
    const started = now()
    const headers = {
      "content-type": "application/json; charset=utf-8",
      "user-agent": USER_AGENT,
      "x-seomeow-signature": await signWebhookPayload(body, opts.secret, Math.floor(now() / 1000)),
      "x-seomeow-event": event.type,
      "x-seomeow-event-id": event.id,
      "idempotency-key": event.id,
      "x-seomeow-delivery-attempt": String(attempt),
    }
    const at = new Date(started).toISOString()
    try {
      const res = await send({ url: opts.target, headers, body })
      const ms = now() - started
      if (res.status >= 200 && res.status < 300) {
        const { url, duplicate } = siteUrlFrom(res.body)
        opts.log?.({ ...base, at, attempt, outcome: duplicate ? "duplicate" : "delivered", status: res.status, ms, ...(url ? { siteUrl: url } : {}) })
        return { ok: true, duplicate, attempts: attempt, status: res.status, ...(url ? { siteUrl: url } : {}) }
      }
      const retry = res.status >= 500 || RETRY_STATUS.has(res.status)
      const error = `HTTP ${res.status}${res.body ? `: ${res.body.slice(0, 200)}` : ""}`
      last = { ok: false, duplicate: false, attempts: attempt, status: res.status, error }
      const final = !retry || attempt === backoff.length
      opts.log?.({ ...base, at, attempt, outcome: final ? "failed" : "retry", status: res.status, ms, error })
      if (final) return last
    } catch (e) {
      const error = (e as Error).message
      last = { ok: false, duplicate: false, attempts: attempt, error }
      const final = e instanceof AddressError || attempt === backoff.length
      opts.log?.({ ...base, at, attempt, outcome: final ? "failed" : "retry", ms: now() - started, error })
      if (final) return last
    }
  }
  return last
}
