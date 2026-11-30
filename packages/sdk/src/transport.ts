import { SeoMeowError } from "./errors.js"

export interface RawResponse {
  status: number
  body: string
}

/**
 * Sends a GET request with a JSON body. `/api/v1/posts/search` expects exactly that, and `fetch`
 * cannot do it (browsers and Node's fetch reject a body on GET), so the client needs a transport.
 */
export type GetWithBody = (url: string, body: string, signal?: AbortSignal) => Promise<RawResponse>

const isNode = typeof process !== "undefined" && typeof process.versions?.node === "string"

/** Node implementation on top of `node:http(s)`. Loaded lazily, so browser bundles never pull it in. */
export const nodeGetWithBody: GetWithBody = async (url, body, signal) => {
  if (!isNode) {
    throw new SeoMeowError(
      "Search uses a GET request with a JSON body, which browsers cannot send. Call searchPosts from a server (Node) or pass a getWithBody transport."
    )
  }
  const target = new URL(url)
  // A variable specifier keeps bundlers from trying to resolve Node built-ins for the browser.
  const moduleName = target.protocol === "http:" ? "node:http" : "node:https"
  const { request } = (await import(/* @vite-ignore */ moduleName)) as typeof import("node:https")
  return new Promise<RawResponse>((resolve, reject) => {
    const req = request(
      target,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
        signal,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }))
        res.on("error", reject)
      }
    )
    req.on("error", reject)
    req.end(body)
  })
}
