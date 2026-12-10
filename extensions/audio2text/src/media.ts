/**
 * Finding and reading a post's recording through public surfaces only.
 *
 * The public API does not say that a post holds a voice message or a video: `/resources` lists the
 * Telegram message numbers of the post as `ImageResource` (a voice post 192 answers
 * `{"id":"192","type":"ImageResource"}`). The blog CDN serves each message's file at
 * `/cdn/m/<number>` on the blog's own host, and a one-byte range request tells its type and size
 * without downloading it (checked on 2026-12-01: 192 `audio/ogg` 4 189 893 bytes, 187 `video/mp4`,
 * 193 `image/jpeg`).
 *
 * Safety: the file address is built here from the blog origin and a number, never taken from a
 * post's text or links; redirects are refused; the size is checked before and while reading.
 */
import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

export type MediaKind = "voice" | "video_note" | "audio" | "video"
export const MEDIA_KINDS: readonly MediaKind[] = ["voice", "video_note", "audio", "video"]

export class MediaError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message)
  }
}

export interface Probe {
  number: number
  url: string
  contentType: string
  /** Total size from Content-Range, or null when the CDN does not say. */
  size: number | null
  /** voice / audio / video; a video is told apart from a round video only after reading it. */
  family: "voice" | "audio" | "video"
}

/** The CDN address of a message's file: the blog origin plus a whole positive number, nothing else. */
export function mediaUrl(blogOrigin: string, n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n > 2 ** 31) throw new MediaError(`not a message number: ${n}`, "bad_number")
  return `${new URL(blogOrigin).origin}/cdn/m/${n}`
}

/** audio/ogg is what Telegram voice messages are (OGG Opus); other audio is an audio file. */
export function familyOf(contentType: string): Probe["family"] | null {
  const ct = contentType.split(";")[0]!.trim().toLowerCase()
  if (ct === "audio/ogg" || ct === "audio/opus") return "voice"
  if (/^audio\/(mpeg|mp3|mp4|m4a|x-m4a|aac|wav|x-wav|webm|flac)$/.test(ct)) return "audio"
  if (/^video\/(mp4|quicktime|webm)$/.test(ct)) return "video"
  return null
}

/** Message numbers a post may hold: the ids of its resources, then the number its slug starts with. */
export function candidateNumbers(slug: string, resourceIds: string[], max = 10): number[] {
  const out: number[] = []
  for (const id of [...resourceIds, /^(\d+)-/.exec(slug)?.[1] ?? ""]) {
    if (!/^\d{1,10}$/.test(id)) continue
    const n = Number(id)
    if (n >= 1 && n <= 2 ** 31 && !out.includes(n)) out.push(n)
  }
  return out.slice(0, max)
}

/** One-byte range request: type and size, no download. Null when it is not a recording. */
export async function probe(fetchImpl: typeof fetch, blogOrigin: string, n: number): Promise<Probe | null> {
  const url = mediaUrl(blogOrigin, n)
  const res = await fetchImpl(url, { headers: { range: "bytes=0-0" }, redirect: "manual" })
  await res.body?.cancel().catch(() => undefined)
  if (res.status >= 300 && res.status < 400) throw new MediaError(`the CDN redirected ${url}; redirects are not followed`, "redirect")
  if (res.status === 404) return null
  if (res.status !== 200 && res.status !== 206) throw new MediaError(`the CDN answered ${res.status} for ${url}`, "cdn_error")
  const contentType = res.headers.get("content-type") ?? ""
  const family = familyOf(contentType)
  if (!family) return null
  const total = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "")?.[1]
  const size = total ? Number(total) : res.status === 200 && res.headers.get("content-length") ? Number(res.headers.get("content-length")) : null
  return { number: n, url, contentType: contentType.split(";")[0]!.trim().toLowerCase(), size, family }
}

/**
 * The whole file, at most `maxBytes` (checked against Content-Length first, then while reading) and
 * within `timeoutMs` (a first fetch of a large video through the CDN took minutes on 2026-12-01).
 */
export async function download(fetchImpl: typeof fetch, url: string, maxBytes: number, timeoutMs = 900_000): Promise<Uint8Array> {
  const signal = AbortSignal.timeout(timeoutMs)
  try {
    return await readCapped(fetchImpl, url, maxBytes, signal)
  } catch (e) {
    if (signal.aborted) throw new MediaError(`${url} did not finish downloading in ${Math.round(timeoutMs / 1000)} s`, "timeout")
    throw e
  }
}

async function readCapped(fetchImpl: typeof fetch, url: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  const res = await fetchImpl(url, { redirect: "manual", signal })
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined)
    throw new MediaError(`the CDN answered ${res.status} for ${url}`, res.status >= 300 && res.status < 400 ? "redirect" : "cdn_error")
  }
  const declared = Number(res.headers.get("content-length") ?? "NaN")
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined)
    throw new MediaError(`${url} is ${declared} bytes, over the ${maxBytes} byte limit`, "too_large")
  }
  const chunks: Uint8Array[] = []
  let got = 0
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array()
  const onAbort = () => void reader.cancel().catch(() => undefined)
  signal.addEventListener("abort", onAbort, { once: true })
  for (;;) {
    const { done, value } = await reader.read()
    if (signal.aborted) throw new MediaError(`${url}: download aborted`, "timeout")
    if (done) break
    got += value.byteLength
    if (got > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new MediaError(`${url} is over the ${maxBytes} byte limit`, "too_large")
    }
    chunks.push(value)
  }
  const out = new Uint8Array(got)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

/* ---------- length and shape without decoding ---------- */

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len))

/** OGG (Opus or Vorbis): the last page's granule position over the sample rate. */
export function oggDuration(b: Uint8Array): number | null {
  if (b.length < 28 || ascii(b, 0, 4) !== "OggS") return null
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const head = b.subarray(0, Math.min(b.length, 512))
  const text = ascii(head, 0, head.length)
  let rate = 0
  let preSkip = 0
  const opus = text.indexOf("OpusHead")
  const vorbis = text.indexOf("\u0001vorbis")
  if (opus >= 0 && opus + 12 <= b.length) {
    rate = 48000
    preSkip = dv.getUint16(opus + 10, true)
  } else if (vorbis >= 0 && vorbis + 16 <= b.length) {
    rate = dv.getUint32(vorbis + 12, true)
  } else return null
  for (let i = b.length - 27; i >= 0; i--) {
    if (b[i] === 0x4f && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53) {
      const granule = Number(dv.getBigUint64(i + 6, true))
      if (granule <= 0 || !rate) return null
      return Math.max(0, (granule - preSkip) / rate)
    }
  }
  return null
}

export interface Mp4Info {
  durationSec: number | null
  width: number | null
  height: number | null
}

/** MP4 / QuickTime: duration from `mvhd`, the video track's size from `tkhd` (a square one is a round video). */
export function mp4Info(b: Uint8Array): Mp4Info | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const info: Mp4Info = { durationSec: null, width: null, height: null }
  let seen = false
  const walk = (start: number, end: number, depth: number) => {
    let at = start
    while (at + 8 <= end && depth < 6) {
      let size = dv.getUint32(at)
      const type = ascii(b, at + 4, 4)
      let header = 8
      if (size === 1 && at + 16 <= end) {
        size = Number(dv.getBigUint64(at + 8))
        header = 16
      } else if (size === 0) size = end - at
      if (size < header || at + size > end) return
      if (type === "ftyp" || type === "moov") seen = true
      if (type === "moov" || type === "trak") walk(at + header, at + size, depth + 1)
      else if (type === "mvhd" && at + header + 32 <= end) {
        const v = b[at + header]
        const scale = v === 1 ? dv.getUint32(at + header + 20) : dv.getUint32(at + header + 12)
        const dur = v === 1 ? Number(dv.getBigUint64(at + header + 24)) : dv.getUint32(at + header + 16)
        if (scale) info.durationSec = dur / scale
      } else if (type === "tkhd") {
        const v = b[at + header]
        const off = at + header + (v === 1 ? 88 : 76)
        if (off + 8 <= at + size) {
          const w = dv.getUint32(off) / 65536
          const h = dv.getUint32(off + 4) / 65536
          if (w > 0 && h > 0 && info.width === null) {
            info.width = w
            info.height = h
          }
        }
      }
      at += size
    }
  }
  walk(0, b.length, 0)
  return seen ? info : null
}

export type Exec = (cmd: string, args: string[], opts?: { timeoutMs?: number }) => Promise<{ stdout: string; stderr: string }>

export const execTool: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeoutMs ?? 600_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr: String(stderr) })) : resolve({ stdout: String(stdout), stderr: String(stderr) }),
    )
  })

/** ffprobe as a fallback for formats the readers above do not know (mp3, m4a, webm). Null when absent. */
export async function ffprobeDuration(bytes: Uint8Array, exec: Exec = execTool, ffprobe = "ffprobe"): Promise<number | null> {
  const dir = await mkdtemp(join(tmpdir(), "a2t-probe-"))
  try {
    const file = join(dir, "media")
    await writeFile(file, bytes)
    const { stdout } = await exec(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { timeoutMs: 30_000 })
    const d = Number(stdout.trim())
    return Number.isFinite(d) && d > 0 ? d : null
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export interface MediaFacts {
  kind: MediaKind
  durationSec: number | null
  width?: number
  height?: number
}

/** Kind and length of a downloaded file. */
export async function inspect(bytes: Uint8Array, probed: Probe, exec?: Exec, ffprobe?: string): Promise<MediaFacts> {
  if (probed.family === "video") {
    const m = mp4Info(bytes)
    const square = !!m?.width && !!m.height && Math.abs(m.width - m.height) <= 2
    const durationSec = m?.durationSec ?? (await ffprobeDuration(bytes, exec, ffprobe))
    return { kind: square ? "video_note" : "video", durationSec, ...(m?.width ? { width: m.width, height: m.height! } : {}) }
  }
  if (probed.family === "voice") {
    const d = oggDuration(bytes) ?? (await ffprobeDuration(bytes, exec, ffprobe))
    return { kind: "voice", durationSec: d }
  }
  return { kind: "audio", durationSec: await ffprobeDuration(bytes, exec, ffprobe) }
}
