/**
 * Speech recognition engines, pluggable. The recording goes only to the engine chosen here.
 *
 *   mock        no key, no engine: a clearly marked demo text, never a transcript (default without config)
 *   whispercpp  local whisper.cpp (`whisper-cli`) with a ggml model file; ffmpeg turns the file into
 *               16 kHz WAV first. Nothing leaves the machine, no key, works from any network.
 *   openai      any OpenAI-compatible `POST /audio/transcriptions`: OpenAI Whisper, Groq, a
 *               self-hosted faster-whisper / speaches server, or whisper.cpp's own `whisper-server`
 *               (`--inference-path /v1/audio/transcriptions`). A server on 127.0.0.1 needs no key.
 *
 * Choice: SEOMEOW_AUDIO2TEXT_PROVIDER; otherwise openai only when OPENAI_BASE_URL points at a server
 * on 127.0.0.1 (local, free), whispercpp when SEOMEOW_AUDIO2TEXT_WHISPER_MODEL is set, otherwise mock.
 * A paid remote engine is never picked on its own: an OPENAI_API_KEY that happens to be in the
 * environment is ignored until SEOMEOW_AUDIO2TEXT_PROVIDER=openai says so (see remoteHint).
 */
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { type Exec, execTool, type MediaKind } from "./media.js"
import { isLoopbackHost } from "./net.js"

type Env = Record<string, string | undefined>

export class ConfigError extends Error {}
export class SttError extends Error {}

/**
 * One piece of recognised speech. `text` keeps the engine's leading space: whisper starts a piece with
 * a space when it starts a new word and without one when it continues a word cut mid-way (seen on
 * whisper-server on 2026-12-01: "шиз" + "отеория"), so pieces are joined as they are, never with " ".
 */
export interface Segment {
  start: number
  end: number
  text: string
}

/** Pieces joined as the engine cut them, newlines dropped, spaces collapsed. */
export function joinPieces(pieces: string[]): string {
  return pieces.join("").replace(/\n/g, "").replace(/\s+/g, " ").trim()
}

export interface Transcript {
  text: string
  language?: string
  segments: Segment[]
}

export interface SttInput {
  bytes: Uint8Array
  contentType: string
  kind: MediaKind
  durationSec: number
  /** Message number, for file names and the demo text only. */
  number: number
}

export interface SttProvider {
  id: "mock" | "whispercpp" | "openai"
  model: string
  /** True for the mock: the text is not a transcript. */
  demo: boolean
  /** True when the recording does not leave this machine (or goes only to a server on 127.0.0.1). */
  local: boolean
  transcribe(input: SttInput): Promise<Transcript>
}

const KIND_RU: Record<MediaKind, string> = { voice: "голосового", video_note: "кружка", audio: "аудио", video: "видео" }

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`
}

export function mockProvider(): SttProvider {
  return {
    id: "mock",
    model: "demo",
    demo: true,
    local: true,
    async transcribe(input) {
      const text = `Демо-режим: здесь будет расшифровка ${KIND_RU[input.kind]} из сообщения ${input.number} длиной ${clock(input.durationSec)}. Движок распознавания не подключён, поэтому это не текст записи.`
      return { text, language: "ru", segments: [{ start: 0, end: input.durationSec, text }] }
    },
  }
}

const LANG_NAMES: Record<string, string> = { russian: "ru", english: "en", german: "de", ukrainian: "uk", kazakh: "kk", spanish: "es", french: "fr" }
const normLang = (l: unknown) => (typeof l === "string" && l ? (LANG_NAMES[l.toLowerCase()] ?? l.toLowerCase()) : undefined)

function cleanSegments(raw: unknown): Segment[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((s) => s as { start?: unknown; end?: unknown; text?: unknown })
    .filter((s) => typeof s.text === "string" && s.text.trim())
    .map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text).replace(/\n/g, "") }))
}

const EXT: Record<string, string> = { "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm", "audio/flac": "flac", "audio/aac": "aac", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" }
export const extFor = (ct: string) => EXT[ct] ?? "bin"

export function openaiProvider(env: Env, fetchImpl: typeof fetch = fetch): SttProvider {
  const base = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "")
  let u: URL
  try {
    u = new URL(base)
  } catch {
    throw new ConfigError(`OPENAI_BASE_URL is not an address: ${base}`)
  }
  const loopback = isLoopbackHost(u.hostname)
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new ConfigError("OPENAI_BASE_URL must be https (http only on 127.0.0.1)")
  const key = env.OPENAI_API_KEY
  if (!key && !loopback) throw new ConfigError("OPENAI_API_KEY is not set (only a server on 127.0.0.1 works without a key)")
  const model = env.SEOMEOW_AUDIO2TEXT_MODEL ?? "whisper-1"
  const format = env.SEOMEOW_AUDIO2TEXT_RESPONSE_FORMAT ?? "verbose_json"
  const language = env.SEOMEOW_AUDIO2TEXT_LANGUAGE && env.SEOMEOW_AUDIO2TEXT_LANGUAGE !== "auto" ? env.SEOMEOW_AUDIO2TEXT_LANGUAGE : undefined
  return {
    id: "openai",
    model,
    demo: false,
    local: loopback,
    async transcribe(input) {
      const form = new FormData()
      form.set("file", new Blob([input.bytes.slice()], { type: input.contentType }), `m${input.number}.${extFor(input.contentType)}`)
      form.set("model", model)
      form.set("response_format", format)
      if (language) form.set("language", language)
      const res = await fetchImpl(`${base}/audio/transcriptions`, {
        method: "POST",
        headers: key ? { authorization: `Bearer ${key}` } : {},
        body: form,
        signal: AbortSignal.timeout(Number(env.SEOMEOW_AUDIO2TEXT_TIMEOUT_MS ?? 600_000)),
      })
      const body = await res.text()
      if (!res.ok) throw new SttError(`speech engine answered ${res.status}: ${body.slice(0, 200).replace(/\s+/g, " ")}`)
      let data: { text?: unknown; language?: unknown; segments?: unknown }
      try {
        data = JSON.parse(body) as typeof data
      } catch {
        throw new SttError("speech engine answered with something other than JSON")
      }
      const text = typeof data.text === "string" ? joinPieces([data.text]) : ""
      if (!text) throw new SttError("speech engine returned no text")
      return { text, language: normLang(data.language), segments: cleanSegments(data.segments) }
    },
  }
}

export function whisperCppProvider(env: Env, exec: Exec = execTool): SttProvider {
  const modelPath = env.SEOMEOW_AUDIO2TEXT_WHISPER_MODEL
  if (!modelPath) throw new ConfigError("SEOMEOW_AUDIO2TEXT_WHISPER_MODEL is not set: the path to a ggml model file (ggml-small.bin, ggml-large-v3-turbo.bin)")
  if (!existsSync(modelPath)) throw new ConfigError(`no model file at SEOMEOW_AUDIO2TEXT_WHISPER_MODEL (${modelPath})`)
  const bin = env.SEOMEOW_AUDIO2TEXT_WHISPER_BIN ?? "whisper-cli"
  const ffmpeg = env.SEOMEOW_AUDIO2TEXT_FFMPEG ?? "ffmpeg"
  const language = env.SEOMEOW_AUDIO2TEXT_LANGUAGE ?? "auto"
  const threads = env.SEOMEOW_AUDIO2TEXT_THREADS ?? "4"
  return {
    id: "whispercpp",
    model: modelPath.split(/[\\/]/).at(-1)!,
    demo: false,
    local: true,
    async transcribe(input) {
      const dir = await mkdtemp(join(tmpdir(), "a2t-"))
      try {
        const src = join(dir, `in.${extFor(input.contentType)}`)
        const wav = join(dir, "in.wav")
        await writeFile(src, input.bytes)
        try {
          await exec(ffmpeg, ["-nostdin", "-v", "error", "-y", "-i", src, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], { timeoutMs: 300_000 })
        } catch (e) {
          throw new SttError(`ffmpeg could not read the recording (${(e as Error).message.split("\n")[0]}); is ffmpeg installed?`)
        }
        const base = join(dir, "out")
        try {
          await exec(bin, ["-m", modelPath, "-f", wav, "-l", language, "-t", threads, "-oj", "-of", base, "-np"], { timeoutMs: 1_800_000 })
        } catch (e) {
          throw new SttError(`whisper.cpp failed (${(e as Error).message.split("\n")[0]}); is whisper-cli installed?`)
        }
        const data = JSON.parse(await readFile(`${base}.json`, "utf8")) as {
          result?: { language?: string }
          transcription?: { offsets?: { from?: number; to?: number }; text?: string }[]
        }
        const segments = (data.transcription ?? [])
          .filter((s) => typeof s.text === "string" && s.text.trim())
          .map((s) => ({ start: (s.offsets?.from ?? 0) / 1000, end: (s.offsets?.to ?? 0) / 1000, text: s.text!.replace(/\n/g, "") }))
        const text = joinPieces(segments.map((s) => s.text))
        if (!text) throw new SttError("whisper.cpp returned no text")
        return { text, language: normLang(data.result?.language), segments }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}

function loopbackBase(env: Env): boolean {
  if (!env.OPENAI_BASE_URL) return false
  try {
    return isLoopbackHost(new URL(env.OPENAI_BASE_URL).hostname)
  } catch {
    return false
  }
}

export function chooseProvider(env: Env, deps: { fetch?: typeof fetch; exec?: Exec } = {}): SttProvider {
  const id = env.SEOMEOW_AUDIO2TEXT_PROVIDER || (loopbackBase(env) ? "openai" : env.SEOMEOW_AUDIO2TEXT_WHISPER_MODEL ? "whispercpp" : "mock")
  if (id === "mock") return mockProvider()
  if (id === "openai") return openaiProvider(env, deps.fetch)
  if (id === "whispercpp") return whisperCppProvider(env, deps.exec)
  throw new ConfigError(`SEOMEOW_AUDIO2TEXT_PROVIDER: mock, whispercpp or openai (got "${id}")`)
}

/**
 * A line for `status` when a remote engine is configured but not chosen: an OPENAI_API_KEY or a
 * remote OPENAI_BASE_URL in the environment does not send recordings anywhere on its own.
 */
export function remoteHint(env: Env): string | null {
  if (env.SEOMEOW_AUDIO2TEXT_PROVIDER || loopbackBase(env)) return null
  const remoteBase = !!env.OPENAI_BASE_URL && !loopbackBase(env)
  if (!env.OPENAI_API_KEY && !remoteBase) return null
  return `${env.OPENAI_API_KEY ? "OPENAI_API_KEY" : "OPENAI_BASE_URL"} is set but not used: a paid remote engine is chosen only with SEOMEOW_AUDIO2TEXT_PROVIDER=openai (then every new recording goes to that provider without --confirm)`
}
