import assert from "node:assert/strict"
import { createServer } from "node:http"
import { after, before, test } from "node:test"
import { signWebhookPayload, WEBHOOK_SIGNATURE_HEADER } from "@seomeow/sdk"
import { createHandler } from "../src/app.js"

const secret = "test-secret"
const received = []
let base

const server = createServer(
  createHandler({
    secret,
    onEvent: (event) => {
      if (event.data?.fail) throw new Error("boom")
      received.push(event)
    },
  })
)

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

const post = async (body, header) =>
  fetch(`${base}/webhooks/seomeow`, {
    method: "POST",
    headers: header ? { [WEBHOOK_SIGNATURE_HEADER]: header } : {},
    body,
  })

test("GET /health answers ok", async () => {
  const response = await fetch(`${base}/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
})

test("accepts a correctly signed event", async () => {
  const body = JSON.stringify({ id: "evt_1", type: "post.changed", data: { slug: "42-x" } })
  const response = await post(body, await signWebhookPayload(body, secret))
  assert.equal(response.status, 200)
  assert.equal(received.at(-1).id, "evt_1")
})

test("rejects a missing, wrong or stale signature", async () => {
  const body = JSON.stringify({ id: "evt_2", type: "post.changed", data: {} })
  assert.equal((await post(body)).status, 401)
  assert.equal((await post(body, await signWebhookPayload(body, "other-secret"))).status, 401)
  const stale = await signWebhookPayload(body, secret, Math.floor(Date.now() / 1000) - 3600)
  const response = await post(body, stale)
  assert.equal(response.status, 401)
  assert.deepEqual(await response.json(), { error: "timestamp_out_of_tolerance" })
})

test("rejects a body changed after signing", async () => {
  const body = JSON.stringify({ id: "evt_3", type: "post.changed", data: {} })
  const header = await signWebhookPayload(body, secret)
  assert.equal((await post(body.replace("evt_3", "evt_4"), header)).status, 401)
})

test("returns 500 when the handler fails, so the delivery is retried", async () => {
  const body = JSON.stringify({ id: "evt_5", type: "post.changed", data: { fail: true } })
  assert.equal((await post(body, await signWebhookPayload(body, secret))).status, 500)
})

test("unknown routes and methods", async () => {
  assert.equal((await fetch(`${base}/nope`)).status, 404)
  assert.equal((await fetch(`${base}/webhooks/seomeow`)).status, 405)
})
