import { createServer } from "node:http"
import { createClient } from "@seomeow/sdk"
import { createHandler, WEBHOOK_PATH } from "./app.js"

const port = Number(process.env.PORT ?? 3000)
const secret = process.env.SEOMEOW_WEBHOOK_SECRET
const channel = process.env.SEOMEOW_CHANNEL // e.g. Alexandr_Palchikov, for reading the public API

if (!secret) {
  console.error("Set SEOMEOW_WEBHOOK_SECRET (copy .env.example to .env).")
  process.exit(1)
}

const api = channel ? createClient(channel) : null

/** Your extension's logic. Replace this with what the extension should do. */
async function onEvent(event) {
  console.log(`event ${event.type} (${event.id})`, JSON.stringify(event.data))

  if (event.type === "post.changed" && api && event.data?.slug) {
    // The public API is open: fetch the full post and do something useful with it.
    const post = await api.getPost(event.data.slug)
    console.log(`post "${post.title ?? post.slug}" → ${api.postUrl(post.slug)}`)
  }
}

createServer(createHandler({ secret, onEvent })).listen(port, () => {
  console.log(`Extension listening on http://localhost:${port}`)
  console.log(`  health:  GET  http://localhost:${port}/health`)
  console.log(`  webhook: POST http://localhost:${port}${WEBHOOK_PATH}`)
})
