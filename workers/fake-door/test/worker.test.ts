import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { formatReport } from "../scripts/report.js"
import {
  BODY_MAX,
  createHandler,
  type D1Like,
  EVENT_TYPES,
  NOTE_MAX,
  PAGES,
  RateLimiter,
  rateKey,
  safeEqual,
  sanitizeEvent,
  UTM_KEYS,
} from "../src/index.js"
import * as site from "../../../site/src/fakedoor.js"

const DIR = join(import.meta.dirname, "..")
const ORIGIN = "https://extensions.seomeow.com"
const TOKEN = "test-report-token"

/** D1's prepare/bind/run/all over node:sqlite (Node 22+), with the real schema. */
function sqliteDb(): D1Like | null {
  let DatabaseSync: (new (path: string) => { exec(sql: string): void; prepare(sql: string): { run(...v: unknown[]): unknown; all(...v: unknown[]): unknown[] } }) | undefined
  try {
    DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync
  } catch {
    return null
  }
  if (!DatabaseSync) return null
  const db = new DatabaseSync(":memory:")
  db.exec(readFileSync(join(DIR, "schema.sql"), "utf8"))
  return {
    prepare(sql) {
      return {
        bind(...values) {
          const stmt = db.prepare(sql)
          return {
            run: async () => stmt.run(...values),
            all: async <T>() => ({ results: stmt.all(...values).map((r) => ({ ...(r as object) })) as T[] }),
          }
        },
      }
    },
  }
}

/** Records inserts only: enough for the /events tests on any Node version. */
function memoryDb(): D1Like & { rows: unknown[][] } {
  const rows: unknown[][] = []
  return {
    rows,
    prepare() {
      return {
        bind(...values) {
          return {
            run: async () => rows.push(values),
            all: async <T>() => ({ results: [] as T[] }),
          }
        },
      }
    },
  }
}

const event = (over: Record<string, unknown> = {}) => ({
  v: 1,
  type: "click",
  button: "detail-connect",
  ext: "translate",
  page: "ext",
  lang: "ru",
  ref: "google.com",
  utm: { utm_source: "tg" },
  ts: "2026-12-09T10:00:00.000Z",
  gated: true,
  ...over,
})

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://api.example/events", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "text/plain;charset=UTF-8", "CF-Connecting-IP": "203.0.113.7", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

describe("fake-door worker: the event contract matches the site", () => {
  it("types, pages and utm keys are the same lists on both sides", () => {
    expect([...EVENT_TYPES]).toEqual([...site.EVENT_TYPES])
    expect([...PAGES]).toEqual([...site.PAGES])
    expect([...UTM_KEYS]).toEqual([...site.UTM_KEYS])
    expect(NOTE_MAX).toBe(site.NOTE_MAX)
  })

  it("every event the site builds passes the worker's check unchanged", () => {
    for (const button of Object.keys(site.TRACKED_BUTTONS)) {
      const built = site.buildEvent(
        { type: "join_click", button, ext: "translate", gated: true, note: "хочу перевести блог" },
        { href: "https://extensions.seomeow.com/?utm_source=tg#/ext/translate", referrer: "https://www.google.com/search?q=x", lang: "ru" },
      )
      const checked = sanitizeEvent(JSON.parse(JSON.stringify(built)))
      expect(checked.ok, button).toBe(true)
      if (checked.ok) {
        expect(checked.row).toMatchObject({ button, ext: "translate", page: "ext", ref: "www.google.com", utm_source: "tg", note: "хочу перевести блог", gated: 1 })
      }
    }
  })
})

describe("fake-door worker: validation", () => {
  it("keeps known fields only and uses its own time", () => {
    const now = new Date("2026-12-09T12:00:00.000Z")
    const checked = sanitizeEvent(event({ ip: "1.2.3.4", userAgent: "x", sid: "abc" }), now)
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    expect(checked.row.ts).toBe(now.toISOString())
    expect(Object.keys(checked.row).sort()).toEqual(
      ["button", "ext", "gated", "lang", "note", "page", "ref", "ts", "type", "utm_campaign", "utm_content", "utm_medium", "utm_source", "utm_term"].sort(),
    )
    expect(JSON.stringify(checked.row)).not.toMatch(/1\.2\.3\.4|abc/)
  })

  it("rejects unknown types, bad button and extension ids, non-objects", () => {
    expect(sanitizeEvent(event({ type: "pageview" }))).toEqual({ ok: false, field: "type" })
    expect(sanitizeEvent(event({ button: "<script>" }))).toEqual({ ok: false, field: "button" })
    expect(sanitizeEvent(event({ button: "x".repeat(41) }))).toEqual({ ok: false, field: "button" })
    expect(sanitizeEvent(event({ ext: "../etc" }))).toEqual({ ok: false, field: "ext" })
    expect(sanitizeEvent([1, 2])).toEqual({ ok: false, field: "body" })
    expect(sanitizeEvent("click")).toEqual({ ok: false, field: "body" })
  })

  it("cuts the note to 500 characters, utm to 100, drops a referrer that is not a host name", () => {
    const checked = sanitizeEvent(event({ note: `  ${"я".repeat(900)}\u0007 `, utm: { utm_source: "s".repeat(300), utm_x: "no" }, ref: "https://a.b/c?d" }))
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    expect(checked.row.note).toHaveLength(500)
    expect(checked.row.utm_source).toHaveLength(100)
    expect(checked.row.ref).toBe("")
    expect(JSON.stringify(checked.row)).not.toContain("utm_x")
  })

  it("an unknown page becomes other, an unknown language ru", () => {
    const checked = sanitizeEvent(event({ page: "admin", lang: "de" }))
    expect(checked.ok && checked.row.page).toBe("other")
    expect(checked.ok && checked.row.lang).toBe("ru")
  })
})

describe("fake-door worker: POST /events", () => {
  it("stores a valid event and answers 204 with CORS for the marketplace only", async () => {
    const db = memoryDb()
    const handle = createHandler({ limiter: new RateLimiter() })
    const response = await handle(post(event()), { DB: db, ALLOWED_ORIGINS: ORIGIN })
    expect(response.status).toBe(204)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN)
    expect(db.rows).toHaveLength(1)
    // No IP in what is stored.
    expect(JSON.stringify(db.rows)).not.toContain("203.0.113.7")
  })

  it("refuses other origins and requests without Origin", async () => {
    const db = memoryDb()
    const handle = createHandler({ limiter: new RateLimiter() })
    const evil = await handle(post(event(), { Origin: "https://evil.example" }), { DB: db, ALLOWED_ORIGINS: ORIGIN })
    expect(evil.status).toBe(403)
    expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull()
    const req = new Request("https://api.example/events", { method: "POST", body: JSON.stringify(event()) })
    expect((await handle(req, { DB: db })).status).toBe(403)
    expect(db.rows).toHaveLength(0)
  })

  it("answers the preflight, refuses GET, bad JSON, bad fields and big bodies", async () => {
    const db = memoryDb()
    const handle = createHandler({ limiter: new RateLimiter() })
    const env = { DB: db, ALLOWED_ORIGINS: `${ORIGIN}, http://127.0.0.1:8787` }
    const pre = await handle(new Request("https://api.example/events", { method: "OPTIONS", headers: { Origin: "http://127.0.0.1:8787" } }), env)
    expect(pre.status).toBe(204)
    expect(pre.headers.get("Access-Control-Allow-Methods")).toContain("POST")
    expect((await handle(new Request("https://api.example/events", { headers: { Origin: ORIGIN } }), env)).status).toBe(405)
    expect((await handle(post("{not json"), env)).status).toBe(400)
    const bad = await handle(post(event({ type: "x" })), env)
    expect(bad.status).toBe(400)
    expect(await bad.json()).toEqual({ error: "invalid", field: "type" })
    expect((await handle(post(event({ note: "x".repeat(BODY_MAX) })), env)).status).toBe(413)
    expect(db.rows).toHaveLength(0)
  })

  it("rate-limits one visitor per window and lets the next window through", async () => {
    let clock = new Date("2026-12-09T10:00:00.000Z")
    const handle = createHandler({ limiter: new RateLimiter(3, 60_000), now: () => clock })
    const db = memoryDb()
    const env = { DB: db, ALLOWED_ORIGINS: ORIGIN }
    const codes: number[] = []
    for (let i = 0; i < 5; i++) codes.push((await handle(post(event()), env)).status)
    expect(codes).toEqual([204, 204, 204, 429, 429])
    // Another visitor is not affected.
    expect((await handle(post(event(), { "CF-Connecting-IP": "198.51.100.1" }), env)).status).toBe(204)
    clock = new Date(clock.getTime() + 61_000)
    expect((await handle(post(event()), env)).status).toBe(204)
    expect(db.rows).toHaveLength(5)
  })

  it("the window key is a salted hash, not the IP", async () => {
    const key = await rateKey("203.0.113.7", new Date("2026-12-09T00:00:00Z"))
    expect(key).toMatch(/^[0-9a-f]{16}$/)
    expect(key).not.toContain("203")
    expect(await rateKey("203.0.113.7", new Date("2026-12-10T00:00:00Z"))).not.toBe(key)
  })

  it("unknown paths are 404", async () => {
    const handle = createHandler({ limiter: new RateLimiter() })
    expect((await handle(new Request("https://api.example/"), { DB: memoryDb() })).status).toBe(404)
  })
})

describe("fake-door worker: GET /report", () => {
  it("is closed without the secret, with a wrong one, and when no secret is set", async () => {
    const handle = createHandler({ limiter: new RateLimiter() })
    const get = (auth?: string) => new Request("https://api.example/report", { headers: auth ? { Authorization: auth } : {} })
    expect((await handle(get(), { DB: memoryDb(), REPORT_TOKEN: TOKEN })).status).toBe(401)
    expect((await handle(get("Bearer nope"), { DB: memoryDb(), REPORT_TOKEN: TOKEN })).status).toBe(401)
    expect((await handle(get("Bearer "), { DB: memoryDb() })).status).toBe(401)
    expect((await handle(get(`Bearer ${TOKEN}`), { DB: memoryDb() })).status).toBe(401)
    expect(safeEqual("abc", "abc")).toBe(true)
    expect(safeEqual("abc", "abd")).toBe(false)
    expect(safeEqual("abc", "abcd")).toBe(false)
  })

  const db = sqliteDb()
  it.skipIf(!db)("sums presses, popups, joins and texts from real SQL (node:sqlite with schema.sql)", async () => {
    const clock = new Date("2026-12-09T10:00:00.000Z")
    const handle = createHandler({ limiter: new RateLimiter(1000), now: () => clock })
    const env = { DB: db!, ALLOWED_ORIGINS: ORIGIN, REPORT_TOKEN: TOKEN }
    const send = (over: Record<string, unknown>) => handle(post(event(over)), env)
    await send({})
    await send({})
    await send({ type: "popup_open" })
    await send({ type: "popup_open" })
    await send({ type: "join_click", note: "перевести блог на английский" })
    await send({ type: "popup_close", note: "дорого?" })
    await send({ button: "detail-example", ext: "sitemap", gated: false, ref: "" })
    await send({ button: "nav-cta", ext: null, type: "continue" })
    const response = await handle(new Request("https://api.example/report?days=7", { headers: { Authorization: `Bearer ${TOKEN}` } }), env)
    expect(response.status).toBe(200)
    const report = (await response.json()) as import("../src/index.js").Report
    expect(report.days).toBe(7)
    expect(report.totals).toEqual({ click: 3, popup_open: 2, join_click: 1, continue: 1, popup_close: 1 })
    expect(report.clicks[0]).toEqual({ button: "detail-connect", ext: "translate", gated: 1, n: 2 })
    expect(report.clicks).toContainEqual({ button: "detail-example", ext: "sitemap", gated: 0, n: 1 })
    expect(report.funnel).toContainEqual({ ext: "translate", popups: 2, joins: 1, conversion: 0.5 })
    expect(report.notes.map((n) => n.note).sort()).toEqual(["дорого?", "перевести блог на английский"])
    expect(report.referrers).toEqual([{ ref: "google.com", n: 2 }])
    expect(report.utm[0]).toMatchObject({ utm_source: "tg", n: 3 })
    const text = formatReport(report)
    expect(text).toContain("translate: 2 -> 1 (50%)")
    expect(text).toContain("перевести блог на английский")
  })
})

describe("fake-door worker: config", () => {
  it("wrangler.toml holds placeholders, no account or database ids, no secrets", () => {
    const toml = readFileSync(join(DIR, "wrangler.toml"), "utf8")
    expect(toml).toContain('database_id = "<D1_DATABASE_ID>"')
    expect(toml).not.toMatch(/account_id\s*=/)
    expect(toml).not.toMatch(/[0-9a-f]{32}/)
    expect(toml).not.toMatch(/REPORT_TOKEN\s*=/)
  })
})
