/**
 * site-sync receiver for a Next.js App Router site: copy to app/api/seomeow/route.ts.
 * Set SEOMEOW_SITE_SYNC_SECRET in the environment and point webhook_url to https://<site>/api/seomeow.
 *
 * Saves each post as content/seomeow/<slug>.json (SEOMEOW_CONTENT_DIR to change it); the page
 * example in app/blog/[slug]/page.tsx renders it. On a host without a writable disk (Vercel)
 * replace `save` with a database or KV write. To refresh a statically built page, call
 * `revalidatePath(`/blog/${slug}`)` from "next/cache" after saving.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

export const runtime = "nodejs"

// A slug becomes a file name: starts with a letter or digit, no "..", so "." / ".." / paths are refused.
const SLUG_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

const MAX_BODY = 5 * 1024 * 1024

/** The raw body as text, or null when it is larger than MAX_BODY (read in chunks, never buffered past it). */
async function readBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return null
  if (!req.body) return ""
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

function verify(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false
  let t: number | undefined
  const sigs: Buffer[] = []
  for (const part of header.split(",")) {
    const [k, v] = part.trim().split("=", 2)
    if (k === "t" && /^\d+$/.test(v ?? "")) t = Number(v)
    if (k === "v1" && /^[0-9a-f]{64}$/i.test(v ?? "")) sigs.push(Buffer.from(v!, "hex"))
  }
  if (t === undefined || Math.abs(nowSec - t) > 300) return false
  const expected = createHmac("sha256", secret).update(`${t}.${raw}`).digest()
  return sigs.some((s) => s.length === expected.length && timingSafeEqual(s, expected))
}

interface PostChanged {
  id: string
  type: string
  data: { action: "created" | "edited" | "unpublished"; publish_mode: "publish" | "draft"; slug: string; post?: { slug: string; title: string } }
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.SEOMEOW_SITE_SYNC_SECRET
  if (!secret) return Response.json({ error: "not_configured" }, { status: 500 })
  const raw = await readBody(req)
  if (raw === null) return Response.json({ error: "too_large" }, { status: 413 })
  if (!verify(raw, req.headers.get("x-seomeow-signature"), secret)) return Response.json({ error: "bad_signature" }, { status: 401 })
  let event: PostChanged
  try {
    event = JSON.parse(raw) as PostChanged
  } catch {
    return Response.json({ error: "bad_json" }, { status: 400 })
  }
  const { data } = event
  if (event.type !== "post.changed" || !data || typeof data.slug !== "string" || !SLUG_RE.test(data.slug)) return Response.json({ error: "bad_event" }, { status: 400 })

  const dir = process.env.SEOMEOW_CONTENT_DIR ?? join(process.cwd(), "content", "seomeow")
  const file = join(dir, `${data.slug}.json`)
  const base = (process.env.SITE_URL ?? new URL(req.url).origin).replace(/\/$/, "")
  const pageUrl = data.publish_mode === "draft" ? null : `${base}/blog/${encodeURIComponent(data.slug)}`

  // Idempotency: the stored file remembers the last event id it came from.
  const existing = await readFile(file, "utf8").then((s) => JSON.parse(s) as { eventId?: string }).catch(() => null)
  if (existing?.eventId === event.id) return Response.json({ duplicate: true, ...(pageUrl ? { url: pageUrl } : {}) })

  if (data.action === "unpublished") {
    await rm(file, { force: true })
    return Response.json({ ok: true })
  }
  if (!data.post || data.post.slug !== data.slug) return Response.json({ error: "bad_event" }, { status: 400 })
  await mkdir(dir, { recursive: true })
  await writeFile(file, JSON.stringify({ eventId: event.id, publish_mode: data.publish_mode, post: data.post }, null, 2))
  return Response.json(pageUrl ? { url: pageUrl } : { ok: true })
}
