/**
 * Public addresses used by the marketplace, in one place.
 *
 * SITE_URL: where the marketplace itself is served (the Harbor image from .github/dockerfiles).
 * The build reads the SITE_URL environment variable (repository variable SITE_URL in CI) and
 * falls back to DEFAULT_SITE_URL. It ends up in dist/index.html (canonical, og:url) and
 * dist/llms.txt. README.md, README.en.md, docs/embed.md and site/llms.txt spell the default
 * out; a test keeps them in sync with this constant.
 *
 * TODO(decision): the final public address is not approved yet; extensions.seomeow.com is a
 * placeholder until the owner confirms it.
 */
export const DEFAULT_SITE_URL = "https://extensions.seomeow.com"

/**
 * The SeoMeow bot in MAX. TODO(decision): the link is not known yet. While it is null the
 * "Open the bot in MAX" button is shown disabled with "soon".
 */
export const MAX_BOT_URL: string | null = null

export const REPO_URL = "https://github.com/seo-meow/seomeow-open"
export const SEOMEOW_URL = "https://seomeow.com"

/** The configured marketplace address without a trailing slash; throws on anything but http(s). */
export function siteUrl(value: string | undefined = undefined): string {
  const raw = (value ?? "").trim() || DEFAULT_SITE_URL
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`SITE_URL is not a URL: ${raw}`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`SITE_URL must be http(s): ${raw}`)
  return url.href.replace(/\/+$/, "")
}
