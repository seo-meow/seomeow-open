/**
 * site-sync receiver for an Express app (npm install express).
 *
 *   SEOMEOW_SITE_SYNC_SECRET=whsec_... SITE_URL=https://example.com node server.mjs   # POST http://localhost:3000/api/seomeow
 *
 * Or mount it in your own app; the raw body is required for the signature:
 *
 *   import { seomeowWebhook, saveToDir } from "./server.mjs"
 *   app.post("/api/seomeow", express.raw({ type: "application/json", limit: "5mb" }),
 *     seomeowWebhook({ secret: process.env.SEOMEOW_SITE_SYNC_SECRET, save: saveToDir("./content/seomeow") }))
 *
 * `save(data)` gets the event's `data` ({ action, publish_mode, slug, post }) and returns the page
 * address on your site (or null). Replace it with your database or CMS call.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// A slug becomes a file name: starts with a letter or digit, no "..", so "." / ".." / paths are refused.
const SLUG_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

export function verifySignature(rawBody, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!header) return false
  let t
  const sigs = []
  for (const part of String(header).split(",")) {
    const [k, v] = part.trim().split("=", 2)
    if (k === "t" && /^\d+$/.test(v ?? "")) t = Number(v)
    if (k === "v1" && /^[0-9a-f]{64}$/i.test(v ?? "")) sigs.push(Buffer.from(v, "hex"))
  }
  if (t === undefined || Math.abs(nowSec - t) > 300) return false
  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest()
  return sigs.some((s) => s.length === expected.length && timingSafeEqual(s, expected))
}

/** Saves each post as <dir>/<slug>.json; `unpublished` deletes it. */
export function saveToDir(dir, publicBase = "http://localhost:3000/blog") {
  return async (data) => {
    if (!SLUG_RE.test(data.slug)) throw new Error("bad slug")
    const file = join(dir, `${data.slug}.json`)
    if (data.action === "unpublished") {
      await rm(file, { force: true })
      return null
    }
    await mkdir(dir, { recursive: true })
    await writeFile(file, JSON.stringify(data, null, 2))
    return data.publish_mode === "draft" ? null : `${publicBase}/${encodeURIComponent(data.slug)}`
  }
}

export function seomeowWebhook({ secret, save, seen = new Map() }) {
  if (!secret) throw new Error("SEOMEOW_SITE_SYNC_SECRET is not set")
  return async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    if (!verifySignature(raw, req.get("x-seomeow-signature"), secret)) return res.status(401).json({ error: "bad_signature" })
    let event
    try {
      event = JSON.parse(raw.toString("utf8"))
    } catch {
      return res.status(400).json({ error: "bad_json" })
    }
    if (event?.type !== "post.changed" || typeof event.data?.slug !== "string" || !SLUG_RE.test(event.data.slug)) return res.status(400).json({ error: "bad_event" })
    // In production keep seen ids in your database: this Map is lost on restart.
    if (seen.has(event.id)) return res.status(200).json({ duplicate: true, url: seen.get(event.id) ?? undefined })
    try {
      const url = await save(event.data)
      seen.set(event.id, url)
      // Keep the last 1000 ids (a Map iterates in insertion order).
      while (seen.size > 1000) seen.delete(seen.keys().next().value)
      return res.status(200).json(url ? { url } : { ok: true })
    } catch (e) {
      return res.status(500).json({ error: String(e?.message ?? e) })
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { default: express } = await import("express")
  const app = express()
  const port = Number(process.env.PORT ?? 3000)
  // SITE_URL: the site's public address, for the page address returned to the service.
  const publicBase = `${(process.env.SITE_URL ?? `http://localhost:${port}`).replace(/\/$/, "")}/blog`
  app.post("/api/seomeow", express.raw({ type: "application/json", limit: "5mb" }), seomeowWebhook({ secret: process.env.SEOMEOW_SITE_SYNC_SECRET, save: saveToDir(resolve("content/seomeow"), publicBase) }))
  app.listen(port, () => console.log(`site-sync receiver on http://localhost:${port}/api/seomeow`))
}
