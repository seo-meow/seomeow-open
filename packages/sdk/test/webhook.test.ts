import { describe, expect, it } from "vitest"
import { signWebhookPayload, verifyWebhookSignature } from "../src/index.js"

const secret = "whsec_test"
const payload = JSON.stringify({ id: "evt_1", type: "post.changed", data: { slug: "42-x" } })
const now = 1_790_000_000

describe("webhook signatures", () => {
  it("verifies a payload signed with the same secret", async () => {
    const header = await signWebhookPayload(payload, secret, now)
    expect(header).toMatch(/^t=1790000000,v1=[0-9a-f]{64}$/)
    expect(await verifyWebhookSignature({ payload, header, secret, now: now + 10 })).toEqual({ ok: true, timestamp: now })
    expect(
      await verifyWebhookSignature({ payload: new TextEncoder().encode(payload), header, secret, now })
    ).toEqual({ ok: true, timestamp: now })
  })

  it("matches a known HMAC-SHA256 vector", async () => {
    // printf '1790000000.hello' | openssl dgst -sha256 -hmac whsec_test
    expect(await signWebhookPayload("hello", secret, now)).toBe(
      "t=1790000000,v1=7c99709240c53c0b7a83e3ed27a60fbb26803a4ad7215935b9e2513711ba458d"
    )
  })

  it("rejects a tampered body, a wrong secret and a stale timestamp", async () => {
    const header = await signWebhookPayload(payload, secret, now)
    expect(await verifyWebhookSignature({ payload: `${payload} `, header, secret, now })).toEqual({
      ok: false,
      reason: "signature_mismatch",
    })
    expect(await verifyWebhookSignature({ payload, header, secret: "other", now })).toMatchObject({ ok: false })
    expect(await verifyWebhookSignature({ payload, header, secret, now: now + 301 })).toEqual({
      ok: false,
      reason: "timestamp_out_of_tolerance",
    })
    expect(await verifyWebhookSignature({ payload, header, secret, now: now + 301, toleranceSec: 600 })).toMatchObject({
      ok: true,
    })
  })

  it("rejects missing and malformed headers", async () => {
    expect(await verifyWebhookSignature({ payload, header: undefined, secret })).toEqual({ ok: false, reason: "missing_header" })
    expect(await verifyWebhookSignature({ payload, header: "v1=abc", secret })).toEqual({ ok: false, reason: "malformed_header" })
    expect(await verifyWebhookSignature({ payload, header: "t=abc,v1=" + "0".repeat(64), secret })).toEqual({
      ok: false,
      reason: "malformed_header",
    })
  })

  it("accepts any of several v1 signatures (secret rotation)", async () => {
    const fresh = await signWebhookPayload(payload, secret, now)
    const stale = await signWebhookPayload(payload, "old-secret", now)
    const header = `t=${now},v1=${stale.split("v1=")[1]},v1=${fresh.split("v1=")[1]}`
    expect(await verifyWebhookSignature({ payload, header, secret, now })).toEqual({ ok: true, timestamp: now })
  })
})
