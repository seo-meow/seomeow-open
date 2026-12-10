/**
 * Vercel function (Node.js runtime, Web handler signature). vercel.json rewrites every path here
 * and passes the original path in ?__path=, because a rewrite changes the function URL.
 * Leads: Vercel has no built-in store in this starter, so the form reports "storage not
 * configured" until you plug one in (src/lib/stores.js).
 */
import { createApp } from "../src/app.js"

const app = createApp({ env: process.env, store: null })

/** Restores the original path the visitor asked for. Exported for the tests. */
export function originalRequest(request) {
  const url = new URL(request.url)
  const original = url.searchParams.get("__path")
  if (original === null) return request
  url.searchParams.delete("__path")
  url.pathname = `/${original.replace(/^\/+/, "")}`
  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body
  return new Request(url, { method: request.method, headers: request.headers, ...(hasBody ? { body: request.body, duplex: "half" } : {}) })
}

const handle = (request) => app.handle(originalRequest(request))

export const GET = handle
export const POST = handle
export const OPTIONS = handle
