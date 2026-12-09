/**
 * Model providers for the two optional model steps (light or deep editing, and the topic plan).
 * One interface, three implementations, picked by the environment:
 *
 *   mock       no key, no network. The book is still built: editing becomes a local whitespace and
 *              punctuation clean-up (no model, marked "demo" in the book and the report), the topic
 *              plan groups posts by their tags
 *   openai     any OpenAI-compatible Chat Completions endpoint (OPENAI_BASE_URL): OpenAI, OpenRouter,
 *              YandexGPT or GigaChat through a compatible gateway, a local LM Studio / Ollama / vLLM
 *   anthropic  Claude through the official SDK (@anthropic-ai/sdk, installed on demand)
 *
 * A new provider is one object with `complete(system, user)`.
 */
import { isLoopbackHost } from "./net.js"

export interface Provider {
  id: string
  model: string
  /** true: no model behind it (the mock). */
  demo: boolean
  complete(system: string, user: string): Promise<string>
  /** What the calls so far used: tokens, and the cost in USD when the endpoint reports it (OpenRouter does). */
  usage?(): Usage
}

export interface Usage {
  calls: number
  prompt_tokens: number
  completion_tokens: number
  /** null: the endpoint does not report a cost. */
  cost_usd: number | null
}

/** Stops a run before its model spend goes over SEOMEOW_BOOK_MAX_USD (only where the cost is reported). */
export class BudgetError extends Error {}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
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
    async complete() {
      throw new ProviderError("the mock provider has no model: callers use their demo path")
    },
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function withRetries(once: () => Promise<string>, backoffMs: number[]): Promise<string> {
  let last: unknown
  for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
    try {
      return await once()
    } catch (e) {
      last = e
      if (!(e instanceof ProviderError && e.retryable) || attempt === backoffMs.length) break
      await sleep(backoffMs[attempt]!)
    }
  }
  throw last
}

export interface OpenAIOptions {
  apiKey?: string
  baseUrl?: string
  model?: string
  fetch?: typeof fetch
  backoffMs?: number[]
  timeoutMs?: number
  /** Stop calling once the reported cost reaches this many USD. */
  maxUsd?: number
}

export function openaiProvider(opts: OpenAIOptions): Provider {
  const baseUrl = (opts.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "")
  const url = new URL(`${baseUrl}/chat/completions`)
  const local = isLoopbackHost(url.hostname)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new ConfigError(`OPENAI_BASE_URL must be https (http only for a local server): ${baseUrl}`)
  if (!opts.apiKey && !local) throw new ConfigError("OPENAI_API_KEY is not set (a local OpenAI-compatible server on 127.0.0.1 works without one)")
  if (!opts.model && !/api\.openai\.com$/.test(url.hostname)) throw new ConfigError("set SEOMEOW_BOOK_MODEL (or OPENAI_MODEL): the model name of this endpoint")
  const model = opts.model || "gpt-4.1-mini"
  const doFetch = opts.fetch ?? fetch
  // OpenRouter reports the cost of each call when asked to.
  const openrouter = /(^|\.)openrouter\.ai$/.test(url.hostname)
  const used: Usage = { calls: 0, prompt_tokens: 0, completion_tokens: 0, cost_usd: openrouter ? 0 : null }
  return {
    id: "openai",
    model,
    demo: false,
    usage: () => ({ ...used }),
    complete(system, user) {
      if (opts.maxUsd !== undefined && used.cost_usd !== null && used.cost_usd >= opts.maxUsd) throw new BudgetError(`the model spend reached ${used.cost_usd.toFixed(2)} USD (limit ${opts.maxUsd}, SEOMEOW_BOOK_MAX_USD)`)
      return withRetries(async () => {
        let res: Response
        try {
          res = await doFetch(url, {
            method: "POST",
            headers: { "content-type": "application/json", ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
            body: JSON.stringify({ model, temperature: 0.2, messages: [{ role: "system", content: system }, { role: "user", content: user }], ...(openrouter ? { usage: { include: true } } : {}) }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000),
          })
        } catch (e) {
          throw new ProviderError(`${url.host}: ${(e as Error).message}`, true)
        }
        const body = await res.text()
        if (res.status === 401 || res.status === 403) throw new ProviderError(`${url.host} rejected the key (HTTP ${res.status})`)
        if (res.status === 429 || res.status >= 500) throw new ProviderError(`${url.host}: HTTP ${res.status}`, true)
        if (!res.ok) throw new ProviderError(`${url.host}: HTTP ${res.status} ${body.slice(0, 200)}`)
        let content: unknown
        try {
          const data = JSON.parse(body) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } }
          content = data.choices?.[0]?.message?.content
          used.calls++
          used.prompt_tokens += data.usage?.prompt_tokens ?? 0
          used.completion_tokens += data.usage?.completion_tokens ?? 0
          if (used.cost_usd !== null) used.cost_usd += data.usage?.cost ?? 0
        } catch {
          throw new ProviderError(`${url.host}: the reply is not JSON`)
        }
        if (typeof content !== "string") throw new ProviderError(`${url.host}: no message content in the reply`)
        return content
      }, opts.backoffMs ?? [1000, 4000])
    },
  }
}

export interface AnthropicLike {
  beta: { messages: { create(params: Record<string, unknown>): Promise<{ stop_reason?: string | null; content: { type: string; text?: string }[] }> } }
}

const ANTHROPIC_SDK = "@anthropic-ai/sdk"

async function loadAnthropic(apiKey: string): Promise<AnthropicLike> {
  let mod: { default: new (o: { apiKey: string }) => AnthropicLike }
  try {
    mod = (await import(/* @vite-ignore */ ANTHROPIC_SDK)) as typeof mod
  } catch {
    throw new ConfigError(`the anthropic provider needs the official SDK: run "npm install ${ANTHROPIC_SDK}" in extensions/book`)
  }
  return new mod.default({ apiKey })
}

export function anthropicProvider(opts: { apiKey: string; model?: string; client?: AnthropicLike; backoffMs?: number[] }): Provider {
  if (!opts.apiKey) throw new ConfigError("ANTHROPIC_API_KEY is not set")
  const model = opts.model || "claude-opus-5-5"
  let client = opts.client
  return {
    id: "anthropic",
    model,
    demo: false,
    async complete(system, user) {
      client ??= await loadAnthropic(opts.apiKey)
      const c = client
      return withRetries(async () => {
        let msg: Awaited<ReturnType<AnthropicLike["beta"]["messages"]["create"]>>
        try {
          msg = await c.beta.messages.create({
            model,
            max_tokens: 16000,
            // Server-side fallback when a safety classifier declines (Claude 5.x models).
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            system,
            messages: [{ role: "user", content: user }],
          })
        } catch (e) {
          const status = (e as { status?: number }).status
          if (status === 401 || status === 403) throw new ProviderError(`Anthropic rejected the key (HTTP ${status})`)
          throw new ProviderError(`Anthropic: ${(e as Error).message}`, status === undefined || status === 429 || status >= 500)
        }
        if (msg.stop_reason === "refusal") throw new ProviderError("the model declined this request")
        return msg.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("")
      }, opts.backoffMs ?? [1000, 4000])
    },
  }
}

/**
 * The provider for this environment. SEOMEOW_BOOK_PROVIDER picks one; without it a key picks
 * (ANTHROPIC_API_KEY, then OPENAI_API_KEY or OPENAI_BASE_URL), and with no key at all it is the
 * labelled mock, so the whole flow runs for anyone.
 */
export function chooseProvider(env: Record<string, string | undefined>, fetchImpl?: typeof fetch): Provider {
  const pick = env.SEOMEOW_BOOK_PROVIDER?.trim() || (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY || env.OPENAI_BASE_URL ? "openai" : "mock")
  const model = env.SEOMEOW_BOOK_MODEL?.trim() || undefined
  switch (pick) {
    case "mock":
      return mockProvider()
    case "openai":
      return openaiProvider({ apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL, model: model ?? env.OPENAI_MODEL, fetch: fetchImpl, maxUsd: env.SEOMEOW_BOOK_MAX_USD ? Number(env.SEOMEOW_BOOK_MAX_USD) : undefined })
    case "anthropic":
      return anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY ?? "", model })
    default:
      throw new ConfigError(`unknown SEOMEOW_BOOK_PROVIDER "${pick}": mock, openai or anthropic`)
  }
}
