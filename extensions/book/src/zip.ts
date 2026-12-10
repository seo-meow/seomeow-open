/**
 * A minimal ZIP writer and reader, enough for EPUB (no dependency). EPUB needs two things a generic
 * zip library does not promise: the `mimetype` entry first and stored without compression ("EPUB
 * creators MUST NOT compress or encrypt the mimetype file", W3C EPUB 3.3), and no extra field on it.
 * Other entries are deflated with node:zlib. The reader is used by the structural check and tests.
 */
import { deflateRawSync, inflateRawSync } from "node:zlib"

export interface ZipInput {
  name: string
  data: Uint8Array | string
  /** false: stored (method 0). Default true (deflate, method 8). */
  compress?: boolean
}

export interface ZipEntry {
  name: string
  method: number
  extraLength: number
  data: Buffer
  /** Offset of the local header (the first entry must start at 0). */
  offset: number
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** DOS date and time of a fixed moment, so the same input gives the same bytes. */
function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  }
}

export function writeZip(entries: ZipInput[], when = new Date("2026-01-01T00:00:00Z")): Buffer {
  const { time, date } = dosTime(when)
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  const seen = new Set<string>()
  for (const e of entries) {
    if (seen.has(e.name)) throw new Error(`duplicate zip entry ${e.name}`)
    seen.add(e.name)
    const raw = typeof e.data === "string" ? Buffer.from(e.data, "utf8") : Buffer.from(e.data)
    const compress = e.compress !== false
    const body = compress ? deflateRawSync(raw, { level: 9 }) : raw
    const name = Buffer.from(e.name, "utf8")
    const crc = crc32(raw)
    const flags = /[^\x20-\x7e]/.test(e.name) ? 0x0800 : 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(compress ? 20 : 10, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(compress ? 8 : 0, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, body)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(compress ? 20 : 10, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(compress ? 8 : 0, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(date, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + body.length
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

/** Reads entries in the order of their local headers (walks the archive from byte 0). */
export function readZip(buf: Buffer): ZipEntry[] {
  const out: ZipEntry[] = []
  let p = 0
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const flags = buf.readUInt16LE(p + 6)
    if (flags & 0x0008) throw new Error("zip entries with a data descriptor are not supported")
    const method = buf.readUInt16LE(p + 8)
    const crc = buf.readUInt32LE(p + 14)
    const size = buf.readUInt32LE(p + 18)
    const nameLen = buf.readUInt16LE(p + 26)
    const extraLength = buf.readUInt16LE(p + 28)
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString("utf8")
    const start = p + 30 + nameLen + extraLength
    const body = buf.subarray(start, start + size)
    const data = method === 0 ? Buffer.from(body) : method === 8 ? inflateRawSync(body) : (() => {
      throw new Error(`unsupported zip method ${method} in ${name}`)
    })()
    if (crc32(data) !== crc) throw new Error(`crc mismatch in ${name}`)
    out.push({ name, method, extraLength, data, offset: p })
    p = start + size
  }
  return out
}
