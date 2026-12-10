import type { ExtensionEvent } from "./manifest.js"

/**
 * Webhook signatures (wave 2 draft).
 *
 * Header: `X-SeoMeow-Signature: t=<unix seconds>,v1=<hex>`; several `v1` entries are allowed during
 * secret rotation. `v1` = HMAC-SHA256(secret, `${t}.${rawBody}`) as lowercase hex.
 * Verify against the raw request body, before any JSON parsing.
 */
export const WEBHOOK_SIGNATURE_HEADER = "x-seomeow-signature"
export const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300

/** Envelope of a webhook event (wave 2 draft, may change before release). */
export interface WebhookEvent<T = unknown> {
  id: string
  type: ExtensionEvent
  schema_version: 1
  /** ISO 8601. */
  created_at: string
  channel_id: string
  data: T
}

export type WebhookVerifyResult =
  | { ok: true; timestamp: number }
  | { ok: false; reason: "missing_header" | "malformed_header" | "timestamp_out_of_tolerance" | "signature_mismatch" }

export interface VerifyWebhookOptions {
  /** Raw request body exactly as received. */
  payload: string | Uint8Array
  /** Value of the `X-SeoMeow-Signature` header. */
  header: string | null | undefined
  secret: string
  /** Allowed clock skew in seconds. Default 300. */
  toleranceSec?: number
  /** Current time in unix seconds (tests). */
  now?: number
}

const encoder = new TextEncoder()

function toBytes(payload: string | Uint8Array): Uint8Array {
  return typeof payload === "string" ? encoder.encode(payload) : payload
}

async function hmacHex(secret: string, message: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error("Web Crypto (crypto.subtle) is not available")
  const key = await subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const signature = new Uint8Array(await subtle.sign("HMAC", key, message as BufferSource))
  return Array.from(signature, (b) => b.toString(16).padStart(2, "0")).join("")
}

function signedMessage(timestamp: number, payload: string | Uint8Array): Uint8Array {
  const prefix = encoder.encode(`${timestamp}.`)
  const body = toBytes(payload)
  const message = new Uint8Array(prefix.length + body.length)
  message.set(prefix, 0)
  message.set(body, prefix.length)
  return message
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Parse `t=<ts>,v1=<hex>[,v1=<hex>]`. Returns null when malformed. */
export function parseSignatureHeader(header: string): { timestamp: number; signatures: string[] } | null {
  let timestamp: number | undefined
  const signatures: string[] = []
  for (const part of header.split(",")) {
    const [key, value] = part.trim().split("=", 2)
    if (!key || !value) continue
    if (key === "t" && /^\d+$/.test(value)) timestamp = Number(value)
    if (key === "v1" && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase())
  }
  if (timestamp === undefined || signatures.length === 0) return null
  return { timestamp, signatures }
}

/** Build a signature header for a payload (for tests and local development). */
export async function signWebhookPayload(
  payload: string | Uint8Array,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  return `t=${timestamp},v1=${await hmacHex(secret, signedMessage(timestamp, payload))}`
}

/** Verify a webhook signature and its timestamp window. Never throws on bad input. */
export async function verifyWebhookSignature(options: VerifyWebhookOptions): Promise<WebhookVerifyResult> {
  const { payload, header, secret } = options
  if (!header) return { ok: false, reason: "missing_header" }
  const parsed = parseSignatureHeader(header)
  if (!parsed) return { ok: false, reason: "malformed_header" }
  const now = options.now ?? Math.floor(Date.now() / 1000)
  const tolerance = options.toleranceSec ?? DEFAULT_WEBHOOK_TOLERANCE_SEC
  if (Math.abs(now - parsed.timestamp) > tolerance) return { ok: false, reason: "timestamp_out_of_tolerance" }
  const expected = await hmacHex(secret, signedMessage(parsed.timestamp, payload))
  const match = parsed.signatures.some((signature) => constantTimeEqual(signature, expected))
  return match ? { ok: true, timestamp: parsed.timestamp } : { ok: false, reason: "signature_mismatch" }
}
