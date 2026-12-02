/**
 * The block service: one Web-standard handler (Request -> Response) shared by the Cloudflare
 * Worker (src/worker.js), the Vercel function (api/handler.js) and the local dev server.
 *
 *   GET  /block/<id>?channel=&post=&slot=&lang=&theme=   block document for a sandboxed frame
 *   POST /block/<id>?...                                  form post from inside the frame
 *   GET  /block?slot=&channel=&post=                      RFC 0002 block contract (JSON)
 *   GET  /api/blocks                                      the blocks this service serves (JSON)
 *   GET  /.well-known/seomeow-extension.yaml              manifest for "add by link"
 *   GET  /health
 */
import { BLOCKS } from "./blocks/index.js"
import { blockDocument } from "./lib/block.js"
import { isFrameNonce, isSlot } from "./lib/frame-contract.js"
import { blockDocumentHeaders, frameAncestors, jsonHeaders, makeNonce, textHeaders } from "./lib/headers.js"
import { esc } from "./lib/html.js"
import { ChannelError, DEMO_CHANNEL, channelOrigin, createApi } from "./lib/seomeow-api.js"
import { SafeFetchError } from "./lib/safe-fetch.js"

export const MAX_FORM_BYTES = 8 * 1024

export const NOT_CONFIGURED_MESSAGE =
  "SEOMEOW_CHANNEL is not set: put your channel username (for example my_channel) into SEOMEOW_CHANNEL in wrangler.jsonc, the Cloudflare dashboard or the Vercel project settings, then redeploy"

class NotConfiguredError extends Error {
  constructor() {
    super(NOT_CONFIGURED_MESSAGE)
    this.name = "NotConfiguredError"
  }
}
export const DEV_ERROR_MESSAGE = "internal error: the details are in the terminal running npm run dev"
const RATE_WINDOW_MS = 60_000
const RATE_MAX = 5

function list(value) {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

function lang(params) {
  return params.get("lang") === "en" ? "en" : "ru"
}

function json(status, body, cors = true) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders({ cors }) })
}

function text(status, body) {
  return new Response(body, { status, headers: textHeaders() })
}

function yamlString(value) {
  return JSON.stringify(String(value))
}

/** Reads a urlencoded form body with a hard size limit. */
async function readForm(request) {
  const type = request.headers.get("content-type") ?? ""
  if (!type.startsWith("application/x-www-form-urlencoded")) return { error: 415 }
  const declared = Number(request.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > MAX_FORM_BYTES) return { error: 413 }
  const reader = request.body?.getReader()
  if (!reader) return { form: new URLSearchParams() }
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_FORM_BYTES) {
      await reader.cancel().catch(() => {})
      return { error: 413 }
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let o = 0
  for (const c of chunks) {
    all.set(c, o)
    o += c.byteLength
  }
  return { form: new URLSearchParams(new TextDecoder().decode(all)) }
}

/**
 * @param {{ blocks?: any[], env?: Record<string, string | undefined | object>, fetch?: typeof fetch,
 *           fixtures?: Map<string, unknown>, store?: { add(r: object): Promise<string | void> } | null,
 *           dev?: boolean, cache?: Map<string, any>, srcdoc?: boolean }} [options]
 *
 * `srcdoc` (dev single-origin mode only, ignored unless `dev`): block documents go into srcdoc
 * frames that inherit the page CSP, so the CSP nonce is the frame nonce the page already allows,
 * and form posts go through the page relay (src/lib/single-origin.js).
 */
export function createApp(options = {}) {
  const blocks = options.blocks ?? BLOCKS
  const env = options.env ?? {}
  const dev = Boolean(options.dev)
  const srcdoc = dev && Boolean(options.srcdoc)
  const cache = options.cache ?? new Map()
  const allowHosts = list(env.SEOMEOW_ALLOWED_HOSTS)
  const configured = list(env.SEOMEOW_CHANNELS ?? env.SEOMEOW_CHANNEL)
  // "*" is an explicit choice to answer for any *.seomeow.com channel (public data only).
  const anyChannel = configured.includes("*")
  const allowedChannels = configured.filter((c) => c !== "*")
  const defaultChannel = allowedChannels[0] ?? DEMO_CHANNEL
  const ancestors = frameAncestors({ dev, extra: list(env.SEOMEOW_FRAME_ANCESTORS) })
  const hits = new Map()

  function resolveChannel(params) {
    // In production a deployed service answers only for the channels it was set up for. Without
    // SEOMEOW_CHANNEL it answers for none: a fresh deploy never serves someone else's channel.
    if (!dev && !anyChannel && allowedChannels.length === 0) throw new NotConfiguredError()
    const origin = channelOrigin(params.get("channel") || defaultChannel, allowHosts)
    if (!dev && !anyChannel && !allowedChannels.some((c) => channelOrigin(c, allowHosts) === origin)) {
      throw new ChannelError("this service is not set up for that channel")
    }
    return origin
  }

  function api(origin) {
    return createApi(origin, { fetch: options.fetch, allowHosts, fixtures: options.fixtures, cache })
  }

  function rateLimited(request) {
    const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip") ?? ((request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local")
    const now = Date.now()
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS)
    recent.push(now)
    hits.set(ip, recent)
    if (hits.size > 5000) hits.delete(hits.keys().next().value)
    return recent.length > RATE_MAX
  }

  async function renderBlock(block, params, state, status = 200) {
    const l = lang(params)
    const slot = params.get("slot") || block.slots[0]
    if (!isSlot(slot) || !block.slots.includes(slot)) return text(400, `block ${block.id} does not support slot ${slot}`)
    const origin = resolveChannel(params)
    const post = params.get("post") || null
    const frameNonce = isFrameNonce(params.get("frame")) ? params.get("frame") : ""
    const nonce = srcdoc && frameNonce ? frameNonce : makeNonce()
    let body
    try {
      const data = await block.load({ api: api(origin), post, slot, lang: l, env })
      body = String(block.render({ data, post, slot, lang: l, state }))
    } catch (error) {
      // A failing block never breaks the page: an empty frame for readers, the reason in dev.
      status = 502
      body = dev
        ? `<div class="sm-card" role="alert"><p class="sm-title">${esc(block.id)}: ${esc(error instanceof Error ? error.message : String(error))}</p><p class="sm-muted">dev only: readers get an empty block</p></div>`
        : ""
    }
    const headers = blockDocumentHeaders({ nonce, ancestors, imgOrigins: [origin] })
    return new Response(blockDocument({ block, body, lang: l, theme: params.get("theme"), nonce, frameNonce, relay: srcdoc }), { status, headers })
  }

  function manifest(origin) {
    const id = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/.test(String(env.SEOMEOW_EXTENSION_ID ?? "")) ? env.SEOMEOW_EXTENSION_ID : "my-extension"
    const lines = [
      "# SeoMeow extension manifest served by the block starter.",
      "# Draft fields of RFC 0002 (blocks, frame_url) are comments until the schema has them.",
      `id: ${id}`,
      `name: ${yamlString(env.SEOMEOW_EXTENSION_NAME ?? "My blocks")}`,
      "description:",
      "  ru: \"Блоки для страниц блога: подписка, похожие посты, форма заявки.\"",
      "  en: \"Blocks for blog pages: subscribe, related posts, lead form.\"",
      "author:",
      `  name: ${yamlString(env.SEOMEOW_AUTHOR ?? "Your Name")}`,
      "kind: widget",
      "categories: [embed]",
      "scopes: [posts:read, channel:read]",
      `homepage: ${yamlString(origin)}`,
      `repo: ${yamlString(env.SEOMEOW_REPO ?? "https://github.com/your-org/my-extension")}`,
      "license: Apache-2.0",
      "status: planned",
      "# blocks:",
      ...blocks.map((b) => `#   - { id: ${b.id}, slots: [${b.slots.join(", ")}], mode: frame, min_height: ${b.minHeight}, frame_url: ${origin}/block/${b.id} }`),
    ]
    return lines.join("\n") + "\n"
  }

  async function handle(request) {
    const url = new URL(request.url)
    const params = url.searchParams
    const path = url.pathname.replace(/\/+$/, "") || "/"
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { ...jsonHeaders({ cors: true }), "access-control-allow-methods": "GET", "access-control-max-age": "600" } })
      }
      if (path === "/health") return json(200, { ok: true })
      if (path === "/api/blocks" && request.method === "GET") {
        return json(200, { blocks: blocks.map((b) => ({ id: b.id, title: b.title, slots: b.slots, min_height: b.minHeight })) })
      }
      if (path === "/.well-known/seomeow-extension.yaml" && request.method === "GET") {
        return new Response(manifest(url.origin), { headers: textHeaders("text/yaml; charset=utf-8") })
      }
      if (path === "/block" && request.method === "GET") {
        // RFC 0002 block contract: which frame to show in a slot.
        const slot = params.get("slot") ?? ""
        if (!isSlot(slot)) return json(400, { error: "unknown slot" })
        resolveChannel(params)
        const wanted = env.SEOMEOW_BLOCK ? blocks.find((b) => b.id === env.SEOMEOW_BLOCK) : undefined
        const block = wanted && wanted.slots.includes(slot) ? wanted : blocks.find((b) => b.slots.includes(slot))
        if (!block) return new Response(null, { status: 204, headers: jsonHeaders({ cors: true }) })
        return json(200, { mode: "frame", min_height: block.minHeight, frame_url: `${url.origin}/block/${block.id}` })
      }
      const match = path.match(/^\/block\/([a-z0-9-]{1,42})$/)
      if (match) {
        const block = blocks.find((b) => b.id === match[1])
        if (!block) return text(404, "unknown block")
        if (request.method === "GET") return await renderBlock(block, params)
        if (request.method === "POST") {
          if (typeof block.submit !== "function") return text(405, "this block takes no form posts")
          const { form, error } = await readForm(request)
          if (error) return text(error, error === 413 ? "form too large" : "form must be urlencoded")
          const origin = resolveChannel(params)
          let state
          if (rateLimited(request)) state = { errors: { rate: true } }
          else state = await block.submit({ form, store: options.store ?? null, channel: origin, post: params.get("post") || null, env })
          return await renderBlock(block, params, state, state.errors ? 400 : 200)
        }
        return text(405, "method not allowed")
      }
      if (path === "/") {
        if (!dev && !anyChannel && allowedChannels.length === 0) return text(503, NOT_CONFIGURED_MESSAGE)
        return text(200, [`SeoMeow block service. Blocks: ${blocks.map((b) => `/block/${b.id}`).join(", ")}`, "Manifest: /.well-known/seomeow-extension.yaml"].join("\n"))
      }
      return text(404, "not found")
    } catch (error) {
      if (error instanceof NotConfiguredError) return text(503, error.message)
      if (error instanceof ChannelError) return text(error.message.includes("not set up") ? 403 : 400, error.message)
      if (error instanceof SafeFetchError) return text(502, `upstream blocked: ${error.message}`)
      // The stack goes to the terminal, never into the response: a preview link can be shared.
      if (dev) console.error(error)
      return text(500, dev ? DEV_ERROR_MESSAGE : "internal error")
    }
  }

  return { handle, manifest }
}
