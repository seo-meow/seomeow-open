export class SeoMeowError extends Error {
  override readonly name = "SeoMeowError"
  /** HTTP status, when the server answered. */
  readonly status?: number
  readonly url?: string

  constructor(message: string, options: { status?: number; url?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.status = options.status
    this.url = options.url
  }
}
