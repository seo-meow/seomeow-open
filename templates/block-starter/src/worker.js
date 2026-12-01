/**
 * Cloudflare Workers entry. `wrangler deploy` (or the "Deploy to Cloudflare" button) bundles this
 * file. Optional KV binding LEADS keeps lead-form posts for 90 days; without it the form says that
 * storage is not configured and keeps nothing.
 */
import { createApp } from "./app.js"
import { kvLeadStore } from "./lib/stores.js"

let app
let appEnv

export default {
  async fetch(request, env) {
    if (!app || appEnv !== env) {
      appEnv = env
      app = createApp({ env, store: env.LEADS ? kvLeadStore(env.LEADS) : null })
    }
    return app.handle(request)
  },
}
