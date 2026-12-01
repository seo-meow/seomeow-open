/**
 * Model providers. One interface, three implementations, picked by the environment:
 *
 *   mock       no key, no network: marks each segment "[en demo] ..." so the whole flow is visible;
 *              pages say "demo" and carry noindex
 *   openai     any OpenAI-compatible Chat Completions endpoint (OPENAI_BASE_URL): OpenAI, OpenRouter,
 *              a local LM Studio / Ollama / vLLM server, or any other provider with that API
 *   anthropic  Claude through the official SDK (@anthropic-ai/sdk, installed on demand)
 *
 * A new provider is one object with `translate(texts, source, target, mode)`.
 */
import { isLoopbackHost } from "./net.js"
import { type Mode, parseReply, ReplyError, systemPrompt, userMessage } from "./prompt.js"

export interface TranslateRequest {
  texts: string[]
  source: string
  target: string
  mode: Mode
}

export interface Provider {
  id: "mock" | "openai" | "anthropic" | string
  model: string
  /** true: not a real translation (pages get a banner and noindex). */
  demo: boolean
  translate(req: TranslateRequest): Promise<string[]>
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
    /** The model answered, but not with one string per segment (splitting the batch may help). */
    readonly malformed = false,
  ) {
    super(message)
  }
}

export class ConfigError extends Error {}

export function mockProvider(): Provider {
  return {
    id: "mock",
    model: "mock",
    demo: true,
    async translate({ texts, target }) {
      return texts.map((t) => `[${target} demo] ${t}`)
    },
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Calls `once` and parses the reply; retries a rate limit, a server error or a malformed reply. */
async function withRetries(n: number, once: () => Promise<string>, backoffMs: number[]): Promise<string[]> {
  let last: unknown
  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    try {
      return parseReply(await once(), n)
    } catch (e) {
      last = e
      const retry = e instanceof ReplyError || (e instanceof ProviderError && e.retryable)
      if (!retry || attempt === backoffMs.length) break
      await sleep(backoffMs[attempt]!)
    }
  }
  if (last instanceof ReplyError) throw new ProviderError(`the model's reply could not be used: ${last.message}`, false, true)
  throw last
}

export interface OpenAIOptions {
  apiKey?: string
  baseUrl?: string
  model?: string
  fetch?: typeof fetch
  backoffMs?: number[]
  timeoutMs?: number
}

export function openaiProvider(opts: OpenAIOptions): Provider {
  const baseUrl = (opts.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "")
  const url = new URL(`${baseUrl}/chat/completions`)
  const local = isLoopbackHost(url.hostname)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new ConfigError(`OPENAI_BASE_URL must be https (http only for a local server): ${baseUrl}`)
  if (!opts.apiKey && !local) throw new ConfigError("OPENAI_API_KEY is not set (a local OpenAI-compatible server on 127.0.0.1 works without one)")
  if (!opts.model && !/api\.openai\.com$/.test(url.hostname)) throw new ConfigError("set SEOMEOW_TRANSLATE_MODEL (or OPENAI_MODEL): the model name of this endpoint")
  const model = opts.model || "gpt-4.1-mini"
  const doFetch = opts.fetch ?? fetch
  const backoff = opts.backoffMs ?? [1000, 4000]
  return {
    id: "openai",
    model,
    demo: false,
    translate({ texts, source, target, mode }) {
      return withRetries(
        texts.length,
        async () => {
          let res: Response
          try {
            res = await doFetch(url, {
              method: "POST",
              headers: { "content-type": "application/json", ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
              body: JSON.stringify({
                model,
                temperature: 0.2,
                messages: [
                  { role: "system", content: systemPrompt(source, target, mode) },
                  { role: "user", content: userMessage(texts) },
                ],
              }),
              signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000),
            })
          } catch (e) {
            throw new ProviderError(`${url.host}: ${(e as Error).message}`, true)
          }
          const body = await res.text()
          if (res.status === 401 || res.status === 403) throw new ProviderError(`${url.host} rejected the key (HTTP ${res.status})`)
          if (res.status === 429 || res.status >= 500) throw new ProviderError(`${url.host}: HTTP ${res.status}`, true)
          if (!res.ok) throw new ProviderError(`${url.host}: HTTP ${res.status} ${body.slice(0, 200)}`)
          const content = (JSON.parse(body) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content
          if (typeof content !== "string") throw new ReplyError("no message content in the reply")
          return content
        },
        backoff,
      )
    },
  }
}

export interface AnthropicOptions {
  apiKey: string
  model?: string
  /** Tests inject a client; otherwise @anthropic-ai/sdk is imported at the first call. */
  client?: AnthropicLike
  backoffMs?: number[]
}

/** The part of the official SDK client this provider uses. */
export interface AnthropicLike {
  beta: { messages: { create(params: Record<string, unknown>): Promise<{ stop_reason?: string | null; content: { type: string; text?: string }[] }> } }
}

const ANTHROPIC_SDK = "@anthropic-ai/sdk"

async function loadAnthropic(apiKey: string): Promise<AnthropicLike> {
  let mod: { default: new (o: { apiKey: string }) => AnthropicLike }
  try {
    mod = (await import(/* @vite-ignore */ ANTHROPIC_SDK)) as typeof mod
  } catch {
    throw new ConfigError(`the anthropic provider needs the official SDK: run "npm install ${ANTHROPIC_SDK}" in extensions/translate`)
  }
  return new mod.default({ apiKey })
}

export function anthropicProvider(opts: AnthropicOptions): Provider {
  if (!opts.apiKey) throw new ConfigError("ANTHROPIC_API_KEY is not set")
  const model = opts.model || "claude-opus-5-5"
  let client = opts.client
  return {
    id: "anthropic",
    model,
    demo: false,
    async translate({ texts, source, target, mode }) {
      client ??= await loadAnthropic(opts.apiKey)
      const c = client
      return withRetries(
        texts.length,
        async () => {
          let msg: Awaited<ReturnType<AnthropicLike["beta"]["messages"]["create"]>>
          try {
            msg = await c.beta.messages.create({
              model,
              max_tokens: 16000,
              // Server-side fallback when a safety classifier declines (Claude 5.x models).
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              system: systemPrompt(source, target, mode),
              messages: [{ role: "user", content: userMessage(texts) }],
            })
          } catch (e) {
            const status = (e as { status?: number }).status
            if (status === 401 || status === 403) throw new ProviderError(`Anthropic rejected the key (HTTP ${status})`)
            throw new ProviderError(`Anthropic: ${(e as Error).message}`, status === undefined || status === 429 || status >= 500)
          }
          if (msg.stop_reason === "refusal") throw new ProviderError("the model declined to translate this post")
          return msg.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("")
        },
        opts.backoffMs ?? [1000, 4000],
      )
    },
  }
}

/**
 * The provider for this environment. SEOMEOW_TRANSLATE_PROVIDER picks one; without it a key picks
 * (ANTHROPIC_API_KEY, then OPENAI_API_KEY or OPENAI_BASE_URL), and with no key at all it is the
 * labelled mock, so the flow runs for anyone.
 */
export function chooseProvider(env: Record<string, string | undefined>, fetchImpl?: typeof fetch): Provider {
  const pick = env.SEOMEOW_TRANSLATE_PROVIDER?.trim() || (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY || env.OPENAI_BASE_URL ? "openai" : "mock")
  const model = env.SEOMEOW_TRANSLATE_MODEL?.trim() || undefined
  switch (pick) {
    case "mock":
      return mockProvider()
    case "openai":
      return openaiProvider({ apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL, model: model ?? env.OPENAI_MODEL, fetch: fetchImpl })
    case "anthropic":
      return anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY ?? "", model })
    default:
      throw new ConfigError(`unknown SEOMEOW_TRANSLATE_PROVIDER "${pick}": mock, openai or anthropic`)
  }
}
