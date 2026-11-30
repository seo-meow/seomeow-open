import { verifyWebhookSignature, WEBHOOK_SIGNATURE_HEADER } from "@seomeow/sdk"

export const WEBHOOK_PATH = "/webhooks/seomeow"
const MAX_BODY_BYTES = 1024 * 1024

/**
 * HTTP handler of the extension.
 *   GET  /health            → 200 {"ok":true}
 *   POST /webhooks/seomeow  → verifies X-SeoMeow-Signature, then calls onEvent(event)
 *
 * @param {{ secret: string, onEvent: (event: import("@seomeow/sdk").WebhookEvent) => unknown | Promise<unknown>, toleranceSec?: number }} options
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>}
 */
export function createHandler({ secret, onEvent, toleranceSec }) {
  if (!secret) throw new Error("SEOMEOW_WEBHOOK_SECRET is required")

  return async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://localhost")

    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { ok: true })
    }

    if (url.pathname === WEBHOOK_PATH) {
      if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" })

      let raw
      try {
        raw = await readBody(req)
      } catch {
        return send(res, 413, { error: "payload_too_large" })
      }

      // Verify the raw bytes before parsing: the signature covers the exact body.
      const verified = await verifyWebhookSignature({
        payload: raw,
        header: req.headers[WEBHOOK_SIGNATURE_HEADER],
        secret,
        toleranceSec,
      })
      if (!verified.ok) return send(res, 401, { error: verified.reason })

      let event
      try {
        event = JSON.parse(raw.toString("utf8"))
      } catch {
        return send(res, 400, { error: "invalid_json" })
      }

      try {
        await onEvent(event)
      } catch (error) {
        console.error("onEvent failed:", error)
        // 5xx tells SeoMeow to retry the delivery later.
        return send(res, 500, { error: "handler_failed" })
      }
      return send(res, 200, { received: true })
    }

    return send(res, 404, { error: "not_found" })
  }
}

/** @param {import("node:http").IncomingMessage} req */
async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error("payload too large")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** @param {import("node:http").ServerResponse} res */
function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(body))
}
