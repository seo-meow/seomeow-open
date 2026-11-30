import { SeoMeowError } from "./errors.js"
import { type GetWithBody, nodeGetWithBody, type RawResponse } from "./transport.js"
import type {
  ChannelInfo,
  PageOptions,
  PostDetails,
  PostPage,
  PostResources,
  PostSearchQuery,
  SearchResultPage,
  TagList,
} from "./types.js"
import { channelBaseUrl, postUrl, resolveUrl } from "./url.js"

export interface SeoMeowClientOptions {
  /** Channel username, Telegram link, blog host or blog URL. See `channelBaseUrl`. */
  channel: string
  /** Custom `fetch` (tests, proxies). Default: global `fetch`. */
  fetch?: typeof fetch
  /** Transport for search (GET with a JSON body). Default: `node:https` in Node; unavailable in browsers. */
  getWithBody?: GetWithBody
  /** Request timeout in ms. Default 15000. */
  timeoutMs?: number
}

function pageQuery({ page, size }: PageOptions = {}): string {
  const params = new URLSearchParams()
  if (page !== undefined) params.set("page", String(page))
  if (size !== undefined) params.set("size", String(size))
  const query = params.toString()
  return query ? `?${query}` : ""
}

/** Typed client for one channel's public API. Works in browsers and Node ≥ 20. */
export class SeoMeowClient {
  /** Blog base URL, e.g. `https://alexandr-palchikov.seomeow.com`. */
  readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly getWithBody: GetWithBody
  private readonly timeoutMs: number

  constructor(options: SeoMeowClientOptions) {
    this.baseUrl = channelBaseUrl(options.channel)
    const globalFetch = typeof fetch === "function" ? fetch.bind(globalThis) : undefined
    const fetchImpl = options.fetch ?? globalFetch
    if (!fetchImpl) throw new SeoMeowError("No fetch available: pass options.fetch")
    this.fetchImpl = fetchImpl
    this.getWithBody = options.getWithBody ?? nodeGetWithBody
    this.timeoutMs = options.timeoutMs ?? 15_000
  }

  /** Channel info: name, description, Telegram links, subscribers, avatar. */
  getChannel(): Promise<ChannelInfo> {
    return this.get<ChannelInfo>("/channel")
  }

  /** Latest posts, newest first. */
  listPosts(options?: PageOptions): Promise<PostPage> {
    return this.get<PostPage>(`/posts${pageQuery(options)}`)
  }

  /** Full post with its content tree. */
  getPost(slug: string): Promise<PostDetails> {
    return this.get<PostDetails>(`/posts/${encodeURIComponent(slug)}`)
  }

  /** Images (with alt) and YouTube videos (with transcripts) of a post. */
  getPostResources(slug: string): Promise<PostResources> {
    return this.get<PostResources>(`/posts/${encodeURIComponent(slug)}/resources`)
  }

  /** Featured posts. */
  listFeaturedPosts(): Promise<PostPage> {
    return this.get<PostPage>("/posts/featured")
  }

  /** Posts with a tag (tag slug from `listTags`). */
  listPostsByTag(tag: string, options?: PageOptions): Promise<PostPage> {
    return this.get<PostPage>(`/posts/by-tag/${encodeURIComponent(tag)}${pageQuery(options)}`)
  }

  /** Channel tags (hashtags, cashtags, manual tags). */
  listTags(): Promise<TagList> {
    return this.get<TagList>("/tags")
  }

  /** Full-text search in the channel. Node only (see `GetWithBody`). */
  async searchPosts(query: PostSearchQuery): Promise<SearchResultPage> {
    const url = this.apiUrl("/posts/search")
    const { signal, done } = this.timeout()
    let response: RawResponse
    try {
      response = await this.getWithBody(url, JSON.stringify(query), signal)
    } catch (error) {
      throw this.networkError(url, error)
    } finally {
      done()
    }
    return this.parse<SearchResultPage>(url, response.status, response.body)
  }

  /** Canonical blog page of a post. */
  postUrl(slug: string): string {
    return postUrl(this.baseUrl, slug)
  }

  /** Absolute URL for a relative asset path such as `/cdn/c.jpg`. */
  assetUrl(path: string): string {
    return resolveUrl(this.baseUrl, path)
  }

  private apiUrl(path: string): string {
    return `${this.baseUrl}/api/v1${path}`
  }

  private timeout(): { signal: AbortSignal; done: () => void } {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    return { signal: controller.signal, done: () => clearTimeout(timer) }
  }

  private networkError(url: string, error: unknown): SeoMeowError {
    if (error instanceof SeoMeowError) return error
    const aborted = error instanceof Error && error.name === "AbortError"
    const reason = aborted ? `timed out after ${this.timeoutMs} ms` : error instanceof Error ? error.message : String(error)
    return new SeoMeowError(`Request to ${url} failed: ${reason}`, { url, cause: error })
  }

  private async get<T>(path: string): Promise<T> {
    const url = this.apiUrl(path)
    const { signal, done } = this.timeout()
    let status: number
    let body: string
    try {
      const response = await this.fetchImpl(url, { headers: { accept: "application/json" }, signal })
      status = response.status
      body = await response.text()
    } catch (error) {
      throw this.networkError(url, error)
    } finally {
      done()
    }
    return this.parse<T>(url, status, body)
  }

  private parse<T>(url: string, status: number, body: string): T {
    let data: unknown
    try {
      data = body ? JSON.parse(body) : undefined
    } catch {
      throw new SeoMeowError(`Unexpected non-JSON response (HTTP ${status}) from ${url}`, { status, url })
    }
    if (status < 200 || status >= 300) {
      const problem = (data ?? {}) as { title?: string; detail?: string }
      const reason = [problem.title, problem.detail].filter(Boolean).join(": ") || "request failed"
      throw new SeoMeowError(`${reason} (HTTP ${status})`, { status, url })
    }
    return data as T
  }
}

export function createClient(options: SeoMeowClientOptions | string): SeoMeowClient {
  return new SeoMeowClient(typeof options === "string" ? { channel: options } : options)
}
