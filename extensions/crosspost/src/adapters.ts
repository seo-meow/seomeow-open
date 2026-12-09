import { createHash } from "node:crypto"
import { sniffImage } from "../../book/src/assets.js"
import { guardedFetch } from "../../site-sync/src/blogfetch.js"
import type { Image, Plan, Platform, Post } from "./format.js"
export type Env = Record<string, string | undefined>
export interface Receipt { id: string; uri?: string; cid?: string }
/**
 * send() prepares everything first (media download, uploads, containers) and calls commit() right before the one
 * request that publishes. The service marks the journal entry pending in commit(), so a failed image fetch or upload
 * never leaves an uncertain entry behind.
 */
export interface Adapter { account: string; send: (text: string, images: Image[], key: string, previous: Receipt[], post: Post, commit: () => void, at?: Date) => Promise<Receipt> }
export interface AdapterOptions { sleep?: (ms: number) => Promise<void> }
/** Stable journal identity: case and a leading @ never create a second account. */
export const accountId = (s: string): string => s.trim().toLowerCase().replace(/^@/, "")
export const hash = (s: string): string => createHash("sha256").update(s).digest("hex")
function required(env: Env, key: string): string {
  const value = env[key]?.trim()
  if (!value) throw new Error(`Missing ${key}`)
  return value
}
function origin(raw: string): string {
  const u = new URL(raw)
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash || u.pathname !== "/") throw new Error("Account server must be an https origin")
  return u.origin
}
/** Errors never include provider bodies, request URLs with tokens, or fetch exceptions. */
async function request(fetcher: typeof fetch, url: string, init: RequestInit): Promise<{ data: Record<string, any>; response: Response }> {
  let response: Response
  try { response = await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) }) }
  catch { throw new Error("Provider request failed; reconcile the journal before retrying") }
  if (!response.ok) throw new Error(`Provider HTTP ${response.status}; reconcile the journal before retrying`)
  const raw = await response.text()
  let data: Record<string, any> = {}
  try { if (raw) data = JSON.parse(raw) as Record<string, any> } catch { throw new Error("Invalid provider response") }
  if (data.error || data.errors) throw new Error("Provider reported an error")
  return { data, response }
}
function id(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("Provider returned no publication ID; reconcile the journal")
  return value
}
async function imageData(image: Image, post: Post, fetcher: typeof fetch, maxBytes: number): Promise<{ bytes: Uint8Array; type: string }> {
  const u = new URL(image.url)
  if (u.origin !== new URL(post.url).origin || !u.pathname.startsWith("/cdn/")) throw new Error("Image must be on the source blog CDN")
  let response: Response
  try { response = await guardedFetch(fetcher)(u, { signal: AbortSignal.timeout(20_000), redirect: "error" }) }
  catch { throw new Error("Source image could not be fetched") }
  if (!response.ok) throw new Error(`Source image HTTP ${response.status}`)
  if (Number(response.headers.get("content-length")) > maxBytes) throw new Error("Image exceeds adapter limit")
  const chunks: Uint8Array[] = []
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Empty image")
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw new Error("Image exceeds adapter limit")
      chunks.push(value)
    }
  } finally { await reader.cancel() }
  const bytes = Buffer.concat(chunks)
  const type = sniffImage(bytes)
  if (!type || !["image/jpeg", "image/png"].includes(type)) throw new Error("This adapter accepts JPEG or PNG; convert the source image first")
  return { bytes, type }
}
export function facets(text: string): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = []
  for (const match of text.matchAll(/https?:\/\/[^\s]+|#[\p{L}\p{N}_]+/gu)) {
    const token = match[0].replace(/[),.;!?]+$/, "")
    const start = Buffer.byteLength(text.slice(0, match.index))
    result.push({ index: { byteStart: start, byteEnd: start + Buffer.byteLength(token) }, features: [token.startsWith("#") ? { $type: "app.bsky.richtext.facet#tag", tag: token.slice(1) } : { $type: "app.bsky.richtext.facet#link", uri: token }] })
  }
  return result
}
/** Constructing an adapter validates configuration but makes no requests. */
export function adapter(platform: Platform, env: Env, fetcher: typeof fetch = fetch, options: AdapterOptions = {}): Adapter {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  if (platform === "bluesky") {
    const handle = required(env, "BLUESKY_HANDLE")
    const password = required(env, "BLUESKY_APP_PASSWORD")
    const base = origin(env.BLUESKY_PDS ?? "https://bsky.social")
    let session: { token: string; did: string } | undefined
    return { account: `${base}/${accountId(handle)}`, async send(text, images, _key, previous, post, commit) {
      if (!session) {
        const { data } = await request(fetcher, `${base}/xrpc/com.atproto.server.createSession`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier: handle, password }) })
        session = { token: id(data.accessJwt), did: id(data.did) }
      }
      const headers = { Authorization: `Bearer ${session.token}`, "Content-Type": "application/json" }
      const embedded: Record<string, unknown>[] = []
      for (const image of images) {
        const { bytes, type } = await imageData(image, post, fetcher, 1_000_000)
        const { data } = await request(fetcher, `${base}/xrpc/com.atproto.repo.uploadBlob`, { method: "POST", headers: { ...headers, "Content-Type": type }, body: bytes as BodyInit })
        if (!data.blob) throw new Error("Provider returned no image blob")
        embedded.push({ alt: image.alt, image: data.blob })
      }
      const record = { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString(), facets: facets(text), ...(embedded.length ? { embed: { $type: "app.bsky.embed.images", images: embedded } } : {}), ...(previous.length ? { reply: { root: { uri: previous[0]!.uri, cid: previous[0]!.cid }, parent: { uri: previous.at(-1)!.uri, cid: previous.at(-1)!.cid } } } : {}) }
      commit()
      const { data } = await request(fetcher, `${base}/xrpc/com.atproto.repo.createRecord`, { method: "POST", headers, body: JSON.stringify({ repo: session.did, collection: "app.bsky.feed.post", record }) })
      return { id: id(data.uri), uri: id(data.uri), cid: id(data.cid) }
    } }
  }
  if (platform === "mastodon") {
    const base = origin(required(env, "MASTODON_SERVER"))
    const token = required(env, "MASTODON_TOKEN")
    const account = required(env, "MASTODON_ACCOUNT")
    return { account: `${base}/${accountId(account).replace(/@[^@]+$/, "")}`, async send(text, images, key, previous, post, commit, at) {
      const media: string[] = []
      for (const image of images) {
        const { bytes, type } = await imageData(image, post, fetcher, 8_000_000)
        const form = new FormData()
        form.set("file", new Blob([new Uint8Array(bytes)], { type }), type === "image/png" ? "post.png" : "post.jpg")
        form.set("description", image.alt)
        const { data } = await request(fetcher, `${base}/api/v2/media`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form })
        // 202 uploads must finish before posting; stop rather than silently omit an image.
        if (!data.url) throw new Error("Mastodon image is still processing; reconcile journal before retrying")
        media.push(id(data.id))
      }
      commit()
      const { data } = await request(fetcher, `${base}/api/v1/statuses`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key, "Content-Type": "application/json" }, body: JSON.stringify({ status: text, visibility: "public", media_ids: media, ...(previous.length ? { in_reply_to_id: previous.at(-1)!.id } : {}), ...(at ? { scheduled_at: at.toISOString() } : {}) }) })
      return { id: id(data.id) }
    } }
  }
  if (platform === "threads") {
    const user = required(env, "THREADS_USER_ID")
    if (!/^\d+$/.test(user)) throw new Error("Invalid THREADS_USER_ID")
    const token = required(env, "THREADS_TOKEN")
    const base = "https://graph.threads.com/v1.0"
    return { account: user, async send(text, images, _key, previous, _post, commit) {
      const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
      const { data } = await request(fetcher, `${base}/${user}/threads`, { method: "POST", headers, body: JSON.stringify({ media_type: images.length ? "IMAGE" : "TEXT", text, ...(images.length ? { image_url: images[0]!.url } : {}), ...(previous.length ? { reply_to_id: previous.at(-1)!.id } : {}) }) })
      const container = id(data.id)
      // Meta: publish a container only when GET /{container}?fields=status is FINISHED; check once a minute, at most 5 minutes.
      for (let attempt = 0; ; attempt++) {
        const { data: state } = await request(fetcher, `${base}/${container}?fields=status,error_message`, { method: "GET", headers: { Authorization: `Bearer ${token}` } })
        if (state.status === "FINISHED") break
        if (state.status !== "IN_PROGRESS") throw new Error(`Threads container ${typeof state.status === "string" ? state.status : "has no status"}; nothing published`)
        if (attempt >= 5) throw new Error("Threads container still processing after 5 minutes; nothing published")
        await sleep(attempt === 0 ? 30_000 : 60_000)
      }
      commit()
      const result = await request(fetcher, `${base}/${user}/threads_publish`, { method: "POST", headers, body: JSON.stringify({ creation_id: container }) })
      return { id: id(result.data.id) }
    } }
  }
  if (platform === "linkedin") {
    const person = required(env, "LINKEDIN_PERSON_URN")
    if (!/^urn:li:person:[A-Za-z0-9_-]+$/.test(person)) throw new Error("Invalid LINKEDIN_PERSON_URN")
    const token = required(env, "LINKEDIN_TOKEN")
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" }
    return { account: person, async send(text, images, _key, _previous, post, commit) {
      let asset: string | undefined
      if (images.length) {
        const image = await imageData(images[0]!, post, fetcher, 8_000_000)
        const { data } = await request(fetcher, "https://api.linkedin.com/v2/assets?action=registerUpload", { method: "POST", headers, body: JSON.stringify({ registerUploadRequest: { recipes: ["urn:li:digitalmediaRecipe:feedshare-image"], owner: person, serviceRelationships: [{ relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" }] } }) })
        const upload = data.value?.uploadMechanism?.["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"]?.uploadUrl
        const u = new URL(id(upload))
        if (u.protocol !== "https:" || u.username || u.password || !u.hostname.endsWith(".linkedin.com")) throw new Error("Unexpected LinkedIn upload host")
        let response: Response
        try { response = await fetcher(u, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": image.type }, body: image.bytes as BodyInit, redirect: "error", signal: AbortSignal.timeout(30_000) }) }
        catch { throw new Error("LinkedIn upload failed; reconcile the journal before retrying") }
        if (!response.ok) throw new Error(`LinkedIn upload HTTP ${response.status}`)
        asset = id(data.value?.asset)
      }
      commit()
      const { data, response } = await request(fetcher, "https://api.linkedin.com/v2/ugcPosts", { method: "POST", headers, body: JSON.stringify({ author: person, lifecycleState: "PUBLISHED", specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text }, shareMediaCategory: asset ? "IMAGE" : "NONE", ...(asset ? { media: [{ status: "READY", media: asset, description: { text: images[0]!.alt } }] } : {}) } }, visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" } }) })
      return { id: id(response.headers.get("x-restli-id") ?? data.id) }
    } }
  }
  if (platform === "facebook") {
    const page = required(env, "FACEBOOK_PAGE_ID")
    if (!/^\d+$/.test(page)) throw new Error("Invalid FACEBOOK_PAGE_ID")
    const token = required(env, "FACEBOOK_PAGE_TOKEN")
    return { account: page, async send(text, images, _key, _previous, _post, commit, at) {
      const later = at ? { published: false, scheduled_publish_time: Math.floor(at.getTime() / 1000) } : { published: true }
      commit()
      const { data } = await request(fetcher, `https://graph.facebook.com/v27.0/${page}/${images.length ? "photos" : "feed"}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(images.length ? { url: images[0]!.url, caption: text, ...later, ...(at ? { unpublished_content_type: "SCHEDULED" } : {}) } : { message: text, ...(at ? later : {}) }) })
      return { id: id(data.post_id ?? data.id) }
    } }
  }
  throw new Error(`Manual platform: ${platform}`)
}
export function prepare(plans: Plan[], env: Env, fetcher: typeof fetch, options: AdapterOptions = {}): Map<Platform, Adapter> {
  return new Map(plans.filter(p => p.mode === "auto").map(p => [p.platform, adapter(p.platform, env, fetcher, options)]))
}
