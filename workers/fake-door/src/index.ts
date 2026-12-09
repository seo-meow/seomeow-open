/**
 * Fake-door receiver: a Cloudflare Worker with a D1 table.
 *
 *   POST /events   one event from the marketplace (site/src/fakedoor.ts), sent with sendBeacon as
 *                  text/plain JSON. Only from ALLOWED_ORIGINS; fields checked and cut; a small window
 *                  per visitor against floods. Answers 204.
 *   GET  /report   the summary, behind `Authorization: Bearer <REPORT_TOKEN>`: presses per button and
 *                  extension, popups opened, requests to join, "continue without a request", the
 *                  typed texts, referrers and utm. `?days=30` (1-365).
 *
 * Nothing that identifies a visitor is stored: no IP, no user agent, no cookies, no ids. The flood
 * window keys on a hash of the IP with a daily salt, kept only in this isolate's memory for a minute.
 * Self-contained on purpose: deployed apart from the site, it imports nothing from it.
 */

export const EVENT_TYPES = ["click", "popup_open", "join_click", "continue", "popup_close"] as const
export const PAGES = ["home", "ext", "build", "demo", "other"] as const
export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const
export const NOTE_MAX = 500
export const BODY_MAX = 4096
export const RATE_WINDOW_MS = 60_000
export const RATE_MAX = 60

/** The part of D1 this Worker uses (the test runs the same calls on node:sqlite). */
export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
    }
  }
}

export interface Env {
  DB: D1Like
  /** Comma-separated origins allowed to send events, e.g. "https://extensions.seomeow.com". */
  ALLOWED_ORIGINS?: string
  /** Secret for GET /report (wrangler secret put REPORT_TOKEN). Unset: the report is closed. */
  REPORT_TOKEN?: string
}

export interface StoredEvent {
  ts: string
  type: (typeof EVENT_TYPES)[number]
  button: string
  ext: string | null
  page: (typeof PAGES)[number]
  lang: "ru" | "en"
  ref: string
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_term: string | null
  utm_content: string | null
  gated: 0 | 1
  note: string | null
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const BUTTON = /^[a-z0-9][a-z0-9-]{0,39}$/
const HOST = /^[a-z0-9.-]{1,100}$/

/** Strips control characters and cuts to `max`. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max)
  return clean || null
}

/**
 * Checks one event and keeps only known fields. The time is the receiver's own. Returns the row,
 * or the name of the first bad field.
 */
export function sanitizeEvent(raw: unknown, now: Date = new Date()): { ok: true; row: StoredEvent } | { ok: false; field: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, field: "body" }
  const r = raw as Record<string, unknown>
  if (!EVENT_TYPES.includes(r.type as never)) return { ok: false, field: "type" }
  if (typeof r.button !== "string" || !BUTTON.test(r.button)) return { ok: false, field: "button" }
  if (r.ext !== null && r.ext !== undefined && (typeof r.ext !== "string" || !ID.test(r.ext))) return { ok: false, field: "ext" }
  const page = PAGES.includes(r.page as never) ? (r.page as StoredEvent["page"]) : "other"
  const lang = r.lang === "en" ? "en" : "ru"
  const ref = typeof r.ref === "string" && HOST.test(r.ref.toLowerCase()) ? r.ref.toLowerCase() : ""
  const utm = r.utm && typeof r.utm === "object" && !Array.isArray(r.utm) ? (r.utm as Record<string, unknown>) : {}
  const row: StoredEvent = {
    ts: now.toISOString(),
    type: r.type as StoredEvent["type"],
    button: r.button,
    ext: (r.ext as string | null | undefined) ?? null,
    page,
    lang,
    ref,
    utm_source: text(utm.utm_source, 100),
    utm_medium: text(utm.utm_medium, 100),
    utm_campaign: text(utm.utm_campaign, 100),
    utm_term: text(utm.utm_term, 100),
    utm_content: text(utm.utm_content, 100),
    gated: r.gated === true ? 1 : 0,
    note: text(r.note, NOTE_MAX),
  }
  return { ok: true, row }
}

export function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? "https://extensions.seomeow.com")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean)
}

function cors(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } })
}

/** A fixed window per key, in memory only. `now` and the map are injectable for tests. */
export class RateLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>()
  constructor(
    private readonly max = RATE_MAX,
    private readonly windowMs = RATE_WINDOW_MS,
  ) {}
  allow(key: string, now = Date.now()): boolean {
    if (this.hits.size > 10_000) this.hits.clear()
    const hit = this.hits.get(key)
    if (!hit || now - hit.start >= this.windowMs) {
      this.hits.set(key, { start: now, count: 1 })
      return true
    }
    hit.count += 1
    return hit.count <= this.max
  }
}

/** SHA-256 of the IP with today's date as salt, first 16 hex characters. Never stored. */
export async function rateKey(ip: string, now = new Date()): Promise<string> {
  const data = new TextEncoder().encode(`${now.toISOString().slice(0, 10)}|${ip}`)
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data))
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/** Compares two strings in time that does not depend on where they differ. */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

export const INSERT_SQL = `INSERT INTO events (ts, type, button, ext, page, lang, ref, utm_source, utm_medium, utm_campaign, utm_term, utm_content, gated, note)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

export interface Report {
  since: string
  days: number
  totals: Record<(typeof EVENT_TYPES)[number], number>
  clicks: { button: string; ext: string | null; gated: number; n: number }[]
  popups: { button: string; ext: string | null; n: number }[]
  joins: { button: string; ext: string | null; n: number }[]
  continues: { button: string; ext: string | null; n: number }[]
  /** Per extension: popups opened, requests to join, and their share. */
  funnel: { ext: string | null; popups: number; joins: number; conversion: number }[]
  notes: { ts: string; type: string; button: string; ext: string | null; lang: string; note: string }[]
  referrers: { ref: string; n: number }[]
  utm: { utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; n: number }[]
}

export async function buildReport(db: D1Like, days: number, now = new Date()): Promise<Report> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString()
  const all = async <T>(sql: string): Promise<T[]> => (await db.prepare(sql).bind(since).all<T>()).results
  const group = (type: string) =>
    all<{ button: string; ext: string | null; n: number }>(
      `SELECT button, ext, COUNT(*) AS n FROM events WHERE type = '${type}' AND ts >= ? GROUP BY button, ext ORDER BY n DESC, button, ext`,
    )
  const totalsRows = await all<{ type: string; n: number }>("SELECT type, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY type")
  const totals = Object.fromEntries(EVENT_TYPES.map((t) => [t, totalsRows.find((r) => r.type === t)?.n ?? 0])) as Report["totals"]
  const clicks = await all<Report["clicks"][number]>(
    "SELECT button, ext, MAX(gated) AS gated, COUNT(*) AS n FROM events WHERE type = 'click' AND ts >= ? GROUP BY button, ext ORDER BY n DESC, button, ext",
  )
  const popups = await group("popup_open")
  const joins = await group("join_click")
  const continues = await group("continue")
  const exts = [...new Set([...popups, ...joins].map((r) => r.ext))]
  const sum = (rows: { ext: string | null; n: number }[], ext: string | null) => rows.filter((r) => r.ext === ext).reduce((s, r) => s + r.n, 0)
  const funnel = exts
    .map((ext) => {
      const p = sum(popups, ext)
      const j = sum(joins, ext)
      return { ext, popups: p, joins: j, conversion: p ? Math.round((j / p) * 1000) / 1000 : 0 }
    })
    .sort((a, b) => b.joins - a.joins || b.popups - a.popups)
  const notes = await all<Report["notes"][number]>(
    "SELECT ts, type, button, ext, lang, note FROM events WHERE note IS NOT NULL AND ts >= ? ORDER BY ts DESC LIMIT 200",
  )
  const referrers = await all<Report["referrers"][number]>(
    "SELECT ref, COUNT(*) AS n FROM events WHERE type = 'click' AND ref != '' AND ts >= ? GROUP BY ref ORDER BY n DESC LIMIT 50",
  )
  const utm = await all<Report["utm"][number]>(
    "SELECT utm_source, utm_medium, utm_campaign, COUNT(*) AS n FROM events WHERE type = 'click' AND utm_source IS NOT NULL AND ts >= ? GROUP BY utm_source, utm_medium, utm_campaign ORDER BY n DESC LIMIT 50",
  )
  return { since, days, totals, clicks, popups, joins, continues, funnel, notes, referrers, utm }
}

export interface Deps {
  limiter: RateLimiter
  now?: () => Date
}

export function createHandler(deps: Deps = { limiter: new RateLimiter() }) {
  const now = deps.now ?? (() => new Date())
  return async function handle(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === "/events") return events(request, env)
    if (url.pathname === "/report") return report(request, env, url)
    return json({ error: "not_found" }, 404)
  }

  async function events(request: Request, env: Env): Promise<Response> {
    const origin = (request.headers.get("Origin") ?? "").replace(/\/+$/, "")
    if (!origin || !allowedOrigins(env).includes(origin)) return json({ error: "origin" }, 403)
    const headers = cors(origin)
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers })
    if (request.method !== "POST") return json({ error: "method" }, 405, { ...headers, Allow: "POST, OPTIONS" })
    const length = Number(request.headers.get("Content-Length") ?? "0")
    if (length > BODY_MAX) return json({ error: "too_large" }, 413, headers)
    const ip = request.headers.get("CF-Connecting-IP") ?? ""
    if (!deps.limiter.allow(await rateKey(ip, now()), now().getTime())) return json({ error: "rate_limited" }, 429, headers)
    const body = await request.text()
    if (body.length > BODY_MAX) return json({ error: "too_large" }, 413, headers)
    let raw: unknown
    try {
      raw = JSON.parse(body)
    } catch {
      return json({ error: "invalid", field: "body" }, 400, headers)
    }
    const checked = sanitizeEvent(raw, now())
    if (!checked.ok) return json({ error: "invalid", field: checked.field }, 400, headers)
    const r = checked.row
    await env.DB.prepare(INSERT_SQL)
      .bind(r.ts, r.type, r.button, r.ext, r.page, r.lang, r.ref, r.utm_source, r.utm_medium, r.utm_campaign, r.utm_term, r.utm_content, r.gated, r.note)
      .run()
    return new Response(null, { status: 204, headers })
  }

  async function report(request: Request, env: Env, url: URL): Promise<Response> {
    if (request.method !== "GET") return json({ error: "method" }, 405, { Allow: "GET" })
    const token = env.REPORT_TOKEN ?? ""
    const given = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "")
    if (!token || !given || !safeEqual(given, token)) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" })
    const days = Math.min(365, Math.max(1, Math.floor(Number(url.searchParams.get("days") ?? "30")) || 30))
    return json(await buildReport(env.DB, days, now()))
  }
}

const handle = createHandler()

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env)
  },
}
