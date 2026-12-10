// Sends a signed test event to the local service, the way SeoMeow will (wave 2).
// Usage: npm run send-test-event [-- <slug>]
import { signWebhookPayload, WEBHOOK_SIGNATURE_HEADER } from "@seomeow/sdk"

const port = Number(process.env.PORT ?? 3000)
const secret = process.env.SEOMEOW_WEBHOOK_SECRET
if (!secret) throw new Error("Set SEOMEOW_WEBHOOK_SECRET (copy .env.example to .env).")

const event = {
  id: `evt_test_${Date.now()}`,
  type: "post.changed",
  schema_version: 1,
  created_at: new Date().toISOString(),
  channel_id: "00000000-0000-0000-0000-000000000000",
  data: { slug: process.argv[2] ?? "test-post" },
}
const body = JSON.stringify(event)
const response = await fetch(`http://localhost:${port}/webhooks/seomeow`, {
  method: "POST",
  headers: { "content-type": "application/json", [WEBHOOK_SIGNATURE_HEADER]: await signWebhookPayload(body, secret) },
  body,
})
console.log(response.status, await response.text())
