import type { IncomingMessage, Server, ServerResponse } from "node:http"

export type VerifyResult = { ok: true } | { ok: false; reason: "missing_header" | "malformed_header" | "timestamp_out_of_tolerance" | "signature_mismatch" }

export function verifySignature(rawBody: Buffer | string, header: string | string[] | undefined | null, secret: string, nowSec?: number): VerifyResult

export interface ReceiverOptions {
  secret: string | undefined
  dir: string
  publicUrl: string
  failFirst?: number
  log?: (message: string) => void
}

export function createReceiver(opts: ReceiverOptions): (req: IncomingMessage, res: ServerResponse) => void
export function startReceiver(opts: ReceiverOptions & { port?: number; host?: string }): Promise<Server>
export function savePost(dir: string, data: unknown, publicUrl: string): string | null
export function removePost(dir: string, slug: string): void
export function isSafeSlug(slug: unknown): slug is string
