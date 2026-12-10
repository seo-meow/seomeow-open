#!/usr/bin/env node
/**
 * site-sync receiver for any site with Node 18+. No dependencies: copy this one file.
 *
 *   SEOMEOW_SITE_SYNC_SECRET=whsec_... node receiver.mjs --port 8790 --dir ./site --public-url https://example.com
 *
 * POST /seomeow   verifies X-SeoMeow-Signature over the raw body, skips an event id it already
 *                 has, saves the post and answers {"url": "<page address>"}.
 * GET  /blog/     the saved posts as static pages (for a quick look; a real site renders its own).
 *
 * Saved files (under --dir):
 *   posts/<slug>.json          the post as received (title, html, text, tags, dates, content tree)
 *   blog/<slug>/index.html     a minimal page; publish_mode "draft" goes to drafts/<slug>/index.html
 *   blog/index.html            the list of published posts
 *   events.json                the last 1000 event ids (idempotency)
 * `unpublished` removes the post's files.
 *
 * Replace `savePost` / `removePost` with your CMS or database calls; keep the signature check.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs"
import { createServer } from "node:http"
import { join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const TOLERANCE_SEC = 300
const MAX_BODY = 5 * 1024 * 1024
// A slug becomes a file and folder name below --dir: starts with a letter or digit, no "..", so
// "." / ".." / paths are refused (they would point at the blog folder or the site itself).
const SLUG_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
export const isSafeSlug = (slug) => typeof slug === "string" && SLUG_RE.test(slug)

/** <dir>/<sub>/<name>, refused unless it is strictly inside <dir>/<sub> (a second guard after SLUG_RE). */
function inside(dir, sub, name) {
  if (!isSafeSlug(name.replace(/\.json$/, ""))) throw new Error(`unsafe slug: ${JSON.stringify(name)}`)
  const root = resolve(dir, sub)
  const p = resolve(root, name)
  if (!p.startsWith(root + sep)) throw new Error(`unsafe slug: ${JSON.stringify(name)}`)
  return p
}

/** `t=<unix>,v1=<hex>[,v1=<hex>]`; v1 = HMAC-SHA256(secret, "<t>.<raw body>"). */
export function verifySignature(rawBody, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!header) return { ok: false, reason: "missing_header" }
  let t
  const sigs = []
  for (const part of String(header).split(",")) {
    const [k, v] = part.trim().split("=", 2)
    if (k === "t" && /^\d+$/.test(v ?? "")) t = Number(v)
    if (k === "v1" && /^[0-9a-f]{64}$/i.test(v ?? "")) sigs.push(v.toLowerCase())
  }
  if (t === undefined || sigs.length === 0) return { ok: false, reason: "malformed_header" }
  if (Math.abs(nowSec - t) > TOLERANCE_SEC) return { ok: false, reason: "timestamp_out_of_tolerance" }
  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest()
  const ok = sigs.some((s) => {
    const got = Buffer.from(s, "hex")
    return got.length === expected.length && timingSafeEqual(got, expected)
  })
  return ok ? { ok: true } : { ok: false, reason: "signature_mismatch" }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

function page(post) {
  // post.html comes from SeoMeow, built from the post's content tree with escaped text and safe links only.
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(post.title || post.slug)}</title>
<meta name="description" content="${esc(post.description)}">
<link rel="canonical" href="${esc(post.site_url || "")}">
<style>body{font:18px/1.6 system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 16px;color:#1d1d1f}img{max-width:100%;height:auto;border-radius:8px}.meta{color:#666;font-size:14px}</style>
</head><body>
<p class="meta"><a href="../">Blog</a> | ${esc(post.created_at.slice(0, 10))} | <a href="${esc(post.seomeow_url)}" rel="noopener">Original on SeoMeow</a></p>
<h1>${esc(post.title || post.slug)}</h1>
<article>${post.html}</article>
${post.tags.length ? `<p class="meta">${post.tags.map(esc).join(", ")}</p>` : ""}
</body></html>
`
}

function writeIndex(dir) {
  const postsDir = join(dir, "posts")
  const items = existsSync(postsDir)
    ? readdirSync(postsDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => {
          try {
            return JSON.parse(readFileSync(join(postsDir, f), "utf8"))
          } catch {
            return null
          }
        })
        .filter((e) => e && e.post && e.publish_mode !== "draft")
        .sort((a, b) => b.post.created_at.localeCompare(a.post.created_at))
    : []
  mkdirSync(join(dir, "blog"), { recursive: true })
  writeFileSync(
    join(dir, "blog", "index.html"),
    `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Blog</title><style>body{font:18px/1.6 system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 16px}</style></head><body><h1>Blog</h1><p>${items.length} posts delivered by SeoMeow site-sync</p><ul>${items
      .map((e) => `<li><a href="${esc(e.post.slug)}/">${esc(e.post.title || e.post.slug)}</a> <small>${esc(e.post.created_at.slice(0, 10))}</small></li>`)
      .join("")}</ul></body></html>\n`,
  )
}

export function savePost(dir, data, publicUrl) {
  const post = data.post
  const folder = data.publish_mode === "draft" ? "drafts" : "blog"
  const json = inside(dir, "posts", `${post.slug}.json`)
  const target = inside(dir, folder, post.slug)
  const other = inside(dir, folder === "blog" ? "drafts" : "blog", post.slug)
  mkdirSync(join(dir, "posts"), { recursive: true })
  writeFileSync(json, `${JSON.stringify({ publish_mode: data.publish_mode, action: data.action, post }, null, 2)}\n`)
  rmSync(other, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, "index.html"), page(post))
  writeIndex(dir)
  return folder === "blog" ? `${publicUrl.replace(/\/$/, "")}/blog/${encodeURIComponent(post.slug)}/` : null
}

export function removePost(dir, slug) {
  const paths = [inside(dir, "posts", `${slug}.json`), inside(dir, "blog", slug), inside(dir, "drafts", slug)]
  for (const p of paths) rmSync(p, { recursive: true, force: true })
  writeIndex(dir)
}

/** The fields `page()` and the index use; anything else in the post is kept as received. */
function isPost(p) {
  const str = (v) => typeof v === "string"
  return (
    !!p && typeof p === "object" && str(p.slug) && str(p.html) && str(p.created_at) && /^\d{4}-\d{2}-\d{2}/.test(p.created_at) &&
    Array.isArray(p.tags) && p.tags.every(str) && ["title", "description", "site_url", "seomeow_url"].every((k) => p[k] == null || str(p[k]))
  )
}

function seenEvents(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "events.json"), "utf8"))
  } catch {
    return {}
  }
}

/** Request handler. `failFirst` answers 503 to the first N webhook calls (to watch retries). */
export function createReceiver({ secret, dir, publicUrl, failFirst = 0, log = () => {} }) {
  if (!secret) throw new Error("SEOMEOW_SITE_SYNC_SECRET is not set")
  let failuresLeft = failFirst
  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" })
    res.end(JSON.stringify(body))
  }
  return (req, res) => {
    const url = new URL(req.url, "http://receiver.local")
    if (req.method === "GET" && url.pathname === "/" && existsSync(join(dir, "index.html"))) {
      // The site's home page, e.g. with <meta name="seomeow-site-verification" content="...">.
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      return res.end(readFileSync(join(dir, "index.html")))
    }
    if (req.method === "GET" && url.pathname.startsWith("/blog")) {
      const rel = url.pathname.replace(/^\/+/, "").replace(/\/$/, "/index.html")
      const file = resolve(dir, rel.endsWith(".html") ? rel : `${rel}/index.html`)
      if (!file.startsWith(resolve(dir)) || !existsSync(file)) return json(res, 404, { error: "not_found" })
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      return res.end(readFileSync(file))
    }
    if (req.method !== "POST" || url.pathname !== "/seomeow") return json(res, 404, { error: "not_found" })
    const chunks = []
    let size = 0
    req.on("data", (c) => {
      size += c.length
      if (size <= MAX_BODY) chunks.push(c)
    })
    req.on("end", () => {
      if (size > MAX_BODY) return json(res, 413, { error: "too_large" })
      const raw = Buffer.concat(chunks)
      const check = verifySignature(raw, req.headers["x-seomeow-signature"], secret)
      if (!check.ok) {
        log(`rejected: ${check.reason}`)
        return json(res, 401, { error: check.reason })
      }
      if (failuresLeft > 0) {
        failuresLeft--
        log("503 on purpose (--fail-first)")
        return json(res, 503, { error: "try_later" })
      }
      let event
      try {
        event = JSON.parse(raw.toString("utf8"))
      } catch {
        return json(res, 400, { error: "bad_json" })
      }
      const data = event?.data
      if (event?.type !== "post.changed" || !data || !isSafeSlug(data.slug)) {
        log(`rejected: bad_event (slug ${JSON.stringify(data?.slug)})`)
        return json(res, 400, { error: "bad_event" })
      }
      mkdirSync(dir, { recursive: true })
      const seen = seenEvents(dir)
      if (seen[event.id]) {
        log(`duplicate ${event.id} ${data.slug}`)
        return json(res, 200, { duplicate: true, ...(seen[event.id].url ? { url: seen[event.id].url } : {}) })
      }
      let pageUrl = null
      try {
        if (data.action === "unpublished") removePost(dir, data.slug)
        else if (isPost(data.post) && data.post.slug === data.slug) pageUrl = savePost(dir, data, publicUrl)
        else return json(res, 400, { error: "bad_event" })
      } catch (e) {
        log(`failed: ${e?.message ?? e}`)
        return json(res, 500, { error: "save_failed" })
      }
      seen[event.id] = { at: new Date().toISOString(), slug: data.slug, url: pageUrl }
      const ids = Object.keys(seen)
      for (const id of ids.slice(0, Math.max(0, ids.length - 1000))) delete seen[id]
      writeFileSync(join(dir, "events.json"), JSON.stringify(seen, null, 2))
      log(`${data.action} ${data.slug}${pageUrl ? ` -> ${pageUrl}` : ""}`)
      return json(res, 200, pageUrl ? { url: pageUrl } : { ok: true })
    })
  }
}

export function startReceiver({ port = 8790, host = "127.0.0.1", ...opts }) {
  return new Promise((resolveStart) => {
    const server = createServer(createReceiver(opts))
    server.listen(port, host, () => resolveStart(server))
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`)
    return i === -1 ? def : process.argv[i + 1]
  }
  const port = Number(arg("port", process.env.PORT ?? 8790))
  const dir = resolve(arg("dir", "./site"))
  const publicUrl = arg("public-url", `http://127.0.0.1:${port}`)
  const server = await startReceiver({ port, dir, publicUrl, secret: process.env.SEOMEOW_SITE_SYNC_SECRET, failFirst: Number(arg("fail-first", 0)), log: (m) => console.log(m) })
  console.log(`site-sync receiver on http://127.0.0.1:${server.address().port}/seomeow , pages at /blog/ , files in ${dir}`)
}
