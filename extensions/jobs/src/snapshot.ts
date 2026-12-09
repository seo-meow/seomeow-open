/**
 * A saved copy of a channel's public t.me/s feed: the posts and the channel photo, as read on one day.
 *
 * The marketplace shows the demo sites built from these copies (`npm run site:build` puts them in
 * site/dist/demo/jobs/<channel>/), so the build needs no network and the vacancy addresses stay the
 * same until the copy is taken again with `npm run snapshot`. The sites are built as of the day the
 * copy was read: a vacancy is open or stale by that date.
 *
 * The repository is public: a copy is written with personal contacts masked (phones, e-mails,
 * personal @names, src/redact.ts); the channel's own name and bots stay.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"

import { maskDeep } from "./redact.js"
import { type FeedChannel, type FeedOptions, type FeedPost, feedPost, readFeed, textToContent } from "./telegram.js"
import type { ChannelPhoto } from "./site.js"

export const SNAPSHOT_DIR = join(import.meta.dirname, "..", "demo")

export interface Snapshot {
  /** https://t.me/s/<channel> */
  source: string
  /** When the feed was read (ISO 8601): the date the demo site is built for. */
  read_at: string
  /** The channel; `photo` is the file name of the saved photo next to the JSON. */
  channel: Omit<FeedChannel, "photo"> & { photo?: string }
  posts: FeedPost[]
  /**
   * Older posts saved as plain text (a whole archive is too big as full posts): {id, date, text}. A post
   * in `posts` wins over the same id here; links hidden behind words are not in the text.
   */
  archive?: ArchivePost[]
}

export interface ArchivePost {
  id: number
  /** YYYY-MM-DD */
  date: string
  text: string
}

/** A copy bigger than this is written gzipped (demo/<channel>.json.gz): the repository keeps it small. */
const GZIP_OVER = 1_000_000

/** Writes demo/<name>.json, or demo/<name>.json.gz when it is big, and removes the other one. */
export function writeSnapshot(dir: string, name: string, snap: Snapshot): string {
  mkdirSync(dir, { recursive: true })
  const keep = new Set([name.toLowerCase(), snap.channel.username.toLowerCase()])
  const json = `${asciiJson(maskDeep(snap, keep))}\n`
  const big = json.length > GZIP_OVER
  const file = join(dir, `${name}.json${big ? ".gz" : ""}`)
  writeFileSync(file, big ? gzipSync(json, { level: 9 }) : json)
  rmSync(join(dir, `${name}.json${big ? "" : ".gz"}`), { force: true })
  return file
}

/** The posts of a saved copy: the full ones, then the archive's for the ids they do not have (newest first). */
export function snapshotPosts(s: Snapshot): FeedPost[] {
  const have = new Set(s.posts.map((p) => p.slug))
  const old = (s.archive ?? [])
    // Service messages saved as text: "Channel created", "<channel> pinned «...»".
    .filter((a) => !have.has(String(a.id)) && a.text.trim() && !/^Channel (created|photo|name)/.test(a.text) && !/^.{1,80}? pinned [«"]/.test(a.text))
    .map((a) => feedPost(s.channel.username, String(a.id), `${a.date}T12:00:00.000Z`, textToContent(a.text)))
  return [...s.posts, ...old].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || Number(b.slug) - Number(a.slug))
}

const PHOTO_TYPES: Record<string, ChannelPhoto["ext"]> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }

/**
 * JSON with every character outside ASCII and Cyrillic written as a \u escape: the posts keep their
 * emoji, and the repository's emoji check (scripts/check-emoji.ts) still passes.
 */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[^\u0000-~Ѐ-ӿ]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
}

/** Reads the feed (up to `limit` posts) and the photo, writes demo/<channel>.json and demo/<channel>.<ext>. */
export async function takeSnapshot(
  username: string,
  opts: { fetch?: typeof fetch; limit?: number | "all"; dir?: string; now?: Date; onProgress?: FeedOptions["onProgress"] } = {},
): Promise<{ file: string; posts: number }> {
  const f = opts.fetch ?? fetch
  const dir = opts.dir ?? SNAPSHOT_DIR
  const feed = await readFeed(username, { fetch: f, limit: opts.limit ?? 100, onProgress: opts.onProgress })
  const name = username.toLowerCase()
  mkdirSync(dir, { recursive: true })
  let photo: string | undefined
  if (feed.channel.photo) {
    try {
      const res = await f(feed.channel.photo, { signal: AbortSignal.timeout(15_000) })
      const ext = PHOTO_TYPES[(res.headers.get("content-type") ?? "").split(";")[0]!.trim()]
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (res.ok && ext && bytes.length <= 2_000_000) {
        photo = `${name}.${ext}`
        writeFileSync(join(dir, photo), bytes)
      }
    } catch {
      photo = undefined
    }
  }
  const { photo: _remote, ...channel } = feed.channel
  const snap: Snapshot = { source: `https://t.me/s/${username}`, read_at: (opts.now ?? new Date()).toISOString(), channel: { ...channel, ...(photo ? { photo } : {}) }, posts: feed.posts }
  return { file: writeSnapshot(dir, name, snap), posts: feed.posts.length }
}

/** The saved copy of a channel, or undefined when there is none. */
export function readSnapshot(username: string, dir = SNAPSHOT_DIR): { snapshot: Snapshot; photo?: ChannelPhoto } | undefined {
  const base = join(dir, `${username.toLowerCase()}.json`)
  const gz = existsSync(`${base}.gz`)
  if (!gz && !existsSync(base)) return undefined
  const snapshot = JSON.parse((gz ? gunzipSync(readFileSync(`${base}.gz`)) : readFileSync(base)).toString("utf8")) as Snapshot
  const p = snapshot.channel.photo
  const ext = p?.split(".").pop() as ChannelPhoto["ext"] | undefined
  const photo = p && ext && existsSync(join(dir, p)) ? { bytes: new Uint8Array(readFileSync(join(dir, p))), ext } : undefined
  return { snapshot, photo }
}

/**
 * Adds a channel's archive saved as text ([{id, date, text}], e.g. read from t.me/s once) to its saved
 * copy: the copy keeps its full posts, the archive fills in every older one. Returns the file written.
 */
export function mergeArchive(username: string, archive: ArchivePost[], dir = SNAPSHOT_DIR): { file: string; posts: number; archive: number } {
  const saved = readSnapshot(username, dir)
  if (!saved) throw new Error(`no saved copy of ${username}: npm run snapshot -- --channel ${username}`)
  for (const a of archive) {
    if (!Number.isInteger(a.id) || !/^\d{4}-\d{2}-\d{2}$/.test(a.date) || typeof a.text !== "string") throw new Error(`archive: not {id, date YYYY-MM-DD, text}: ${JSON.stringify(a).slice(0, 80)}`)
  }
  const have = new Set(saved.snapshot.posts.map((p) => p.slug))
  const rest = archive.filter((a) => !have.has(String(a.id))).sort((a, b) => b.id - a.id)
  const snap: Snapshot = { ...saved.snapshot, archive: rest.map(({ id, date, text }) => ({ id, date, text })) }
  return { file: writeSnapshot(dir, username.toLowerCase(), snap), posts: snap.posts.length, archive: rest.length }
}

