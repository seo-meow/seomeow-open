/**
 * A tiny authoritative DNS server over UDP for tests and the demo: a made-up zone answered to
 * node:dns through `systemResolver(["127.0.0.1:<port>"])`, so the check runs through the real
 * resolver code path (c-ares, packet parsing, CNAME chains, NXDOMAIN vs NODATA) without touching
 * anyone's real DNS. Supports A, AAAA, CNAME and TXT. Not for production.
 */
import { createSocket, type Socket } from "node:dgram"

export interface Zone {
  [name: string]: { A?: string[]; AAAA?: string[]; CNAME?: string; TXT?: string[] }
}

const TYPES = { A: 1, CNAME: 5, TXT: 16, AAAA: 28 } as const

function encodeName(name: string): Buffer {
  const parts = name.replace(/\.$/, "").split(".").filter(Boolean)
  return Buffer.concat([...parts.map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p, "ascii")])), Buffer.from([0])])
}

function ipv6Bytes(address: string): Buffer {
  const [head, tail] = address.includes("::") ? address.split("::") : [address, undefined]
  const h = head ? head.split(":").filter(Boolean) : []
  const t = tail !== undefined && tail ? tail.split(":").filter(Boolean) : []
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t]
  const buf = Buffer.alloc(16)
  groups.forEach((g, i) => buf.writeUInt16BE(parseInt(g, 16), i * 2))
  return buf
}

function rr(name: string, type: number, rdata: Buffer, ttl = 60): Buffer {
  const head = Buffer.alloc(10)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(1, 2)
  head.writeUInt32BE(ttl, 4)
  head.writeUInt16BE(rdata.length, 8)
  return Buffer.concat([encodeName(name), head, rdata])
}

function parseQuestion(msg: Buffer): { name: string; type: number; end: number } | null {
  let off = 12
  const labels: string[] = []
  while (off < msg.length) {
    const len = msg[off]!
    if (len === 0) break
    if (len > 63) return null
    labels.push(msg.subarray(off + 1, off + 1 + len).toString("ascii"))
    off += len + 1
  }
  if (off + 5 > msg.length) return null
  return { name: labels.join(".").toLowerCase(), type: msg.readUInt16BE(off + 1), end: off + 5 }
}

export function answer(zone: Zone, msg: Buffer): Buffer | null {
  if (msg.length < 12) return null
  const q = parseQuestion(msg)
  if (!q) return null
  const answers: Buffer[] = []
  let name = q.name
  let exists = false
  for (let hops = 0; hops < 8; hops++) {
    const entry = zone[name]
    if (!entry) break
    exists = true
    if (entry.CNAME && q.type !== TYPES.CNAME) {
      answers.push(rr(name, TYPES.CNAME, encodeName(entry.CNAME)))
      name = entry.CNAME.toLowerCase().replace(/\.$/, "")
      continue
    }
    if (q.type === TYPES.CNAME && entry.CNAME) answers.push(rr(name, TYPES.CNAME, encodeName(entry.CNAME)))
    if (q.type === TYPES.A) for (const a of entry.A ?? []) answers.push(rr(name, TYPES.A, Buffer.from(a.split(".").map(Number))))
    if (q.type === TYPES.AAAA) for (const a of entry.AAAA ?? []) answers.push(rr(name, TYPES.AAAA, ipv6Bytes(a)))
    if (q.type === TYPES.TXT) for (const t of entry.TXT ?? []) answers.push(rr(name, TYPES.TXT, Buffer.concat([Buffer.from([Buffer.byteLength(t)]), Buffer.from(t)])))
    break
  }
  const header = Buffer.alloc(12)
  msg.copy(header, 0, 0, 2)
  const rd = msg[2]! & 0x01
  header[2] = 0x84 | rd // QR, AA, RD copied
  header[3] = 0x80 | (exists ? 0 : 3) // RA, NOERROR or NXDOMAIN
  header.writeUInt16BE(1, 4)
  header.writeUInt16BE(answers.length, 6)
  return Buffer.concat([header, msg.subarray(12, q.end), ...answers])
}

export function startDnsStub(zone: Zone, port = 0): Promise<{ socket: Socket; port: number; close: () => Promise<void> }> {
  const socket = createSocket("udp4")
  socket.on("message", (msg, rinfo) => {
    const out = answer(zone, msg)
    if (out) socket.send(out, rinfo.port, rinfo.address)
  })
  return new Promise((resolve, reject) => {
    socket.once("error", reject)
    socket.bind(port, "127.0.0.1", () => {
      const p = socket.address().port
      resolve({ socket, port: p, close: () => new Promise((r) => socket.close(() => r())) })
    })
  })
}
