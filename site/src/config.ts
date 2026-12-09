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

/**
 * The AI-search readiness audit (repo seo-meow/is-ai-ready, basePath /is-ai-ready on the main site).
 * Public and working today; the extension is-ai-ready opens it from the blog dashboard with
 * ?url=<blog origin> (the field is filled only with AI_READY_URL_PREFILL=true there, is-ai-ready#55).
 */
export const IS_AI_READY_URL = "https://seomeow.com/is-ai-ready"

declare const __SITE_URL__: string | undefined

/** The marketplace address this build is for (SITE_URL at build time), used in prompts. */
export const PUBLIC_SITE_URL: string = typeof __SITE_URL__ === "string" ? __SITE_URL__ : DEFAULT_SITE_URL

/**
 * «Войти» in the header: the SeoMeow login the blogs use (seo-meow/blogs lib/keycloak-config.ts:
 * Keycloak https://auth.seomeow.com, realm seomeow-user, client "website"). The page there is
 * "Вход в личный кабинет | SeoMeow"; after login Keycloak returns to the marketplace (the client
 * accepts *.seomeow.com return addresses), and the app drops the code/state it appends.
 * TODO(decision): the marketplace keeps no session of its own yet, so after login the header still
 * shows «Войти»; the login session itself is shared with the blogs and the dashboard.
 * The build reads SITE_LOGIN_URL to point the button elsewhere; by default it is built from SITE_URL.
 */
export const AUTH_REALM_URL = "https://auth.seomeow.com/realms/seomeow-user"
export const AUTH_CLIENT_ID = "website"

/** The SeoMeow login page that returns to `returnTo` afterwards. */
export function loginUrl(returnTo: string): string {
  const query = new URLSearchParams({ client_id: AUTH_CLIENT_ID, response_type: "code", scope: "openid", redirect_uri: returnTo })
  return `${AUTH_REALM_URL}/protocol/openid-connect/auth?${query.toString().replaceAll("+", "%20")}`
}

/** The login link in site/index.html and the doc pages for the default address. */
export const DEFAULT_LOGIN_URL = loginUrl(`${DEFAULT_SITE_URL}/`)

declare const __SITE_LOGIN_URL__: string | undefined

/** Where «Войти» leads in this build (SITE_LOGIN_URL or the login returning to SITE_URL); the app sets it on [data-login]. */
export const LOGIN_URL: string = typeof __SITE_LOGIN_URL__ === "string" ? __SITE_LOGIN_URL__ : DEFAULT_LOGIN_URL

/** SITE_LOGIN_URL from the environment (http(s) only), else the login that returns to `base`. */
export function siteLoginUrl(value: string | undefined, base: string): string {
  const raw = (value ?? "").trim()
  if (!raw) return loginUrl(`${base}/`)
  const url = new URL(raw)
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`SITE_LOGIN_URL must be http(s): ${raw}`)
  return url.href
}

/** Where the header call to action leads: the SeoMeow bot, as on seomeow.com. */
export const CONNECT_URL = "https://t.me/seomeowbot"

export const REPO_URL = "https://github.com/seo-meow/seomeow-open"
export const SEOMEOW_URL = "https://seomeow.com"

/** Branch the "Open on GitHub" links point to. */
export const GITHUB_BRANCH = "main"

declare const __SITE_SHOW_GITHUB_LINKS__: boolean | undefined
declare const __SITE_FEEDBACK_API_BASE__: string | null | undefined

/**
 * GitHub links (repository, "Open on GitHub" under each doc, manifest files) are hidden unless the
 * build turns them on (they were 404 while the repository was private). The build sets this from the environment
 * variable SITE_SHOW_GITHUB_LINKS (1 or true); default false. Docs are built into the site
 * itself (site/dist/docs/<slug>.html), so every in-site link works either way.
 */
export const SHOW_GITHUB_LINKS: boolean = typeof __SITE_SHOW_GITHUB_LINKS__ === "boolean" ? __SITE_SHOW_GITHUB_LINKS__ : false

/** Reads the SITE_SHOW_GITHUB_LINKS environment value: "1" or "true" turns GitHub links on. */
export function showGithubLinks(value: string | undefined): boolean {
  return /^(?:1|true|yes)$/i.test((value ?? "").trim())
}

/** `https://github.com/seo-meow/seomeow-open/blob/main/<path>` for a file in this repository. */
export function githubBlobUrl(path: string): string {
  return `${REPO_URL}/blob/${GITHUB_BRANCH}/${path.replace(/^\/+/, "")}`
}

/**
 * Base URL of the SeoMeow backend that receives the feedback form
 * (POST <base>/api/v1/extensions/{id}/feedback, backend module extension-feedback, behind its flag).
 * The build reads SITE_FEEDBACK_API_BASE. TODO(decision): the public backend address for the
 * marketplace is not approved yet; while it is null the form explains that sending opens after
 * launch and keeps the text so the visitor can copy it.
 */
export const DEFAULT_FEEDBACK_API_BASE: string | null = null
export const FEEDBACK_API_BASE: string | null =
  typeof __SITE_FEEDBACK_API_BASE__ === "undefined" ? DEFAULT_FEEDBACK_API_BASE : __SITE_FEEDBACK_API_BASE__

/** The feedback API base from the environment, or the default; only http(s) is accepted. */
export function feedbackApiBase(value: string | undefined): string | null {
  const raw = (value ?? "").trim()
  if (!raw) return DEFAULT_FEEDBACK_API_BASE
  const url = new URL(raw)
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`SITE_FEEDBACK_API_BASE must be http(s): ${raw}`)
  return url.href.replace(/\/+$/, "")
}

/**
 * The closed SeoMeow OSS group in Telegram (join by request, an admin approves). The fake-door popup
 * (src/fakedoor.ts) sends visitors here from buttons of extensions that are not open yet.
 */
export const FAKE_DOOR_GROUP_URL = "https://t.me/+QT3EZ5XkK2ZmNzQy"

/**
 * The SeoMeow community group where authors share their versions. TODO(decision): the link is not
 * known yet; while it is null the "Share in the community" button is shown disabled with "soon".
 */
export const COMMUNITY_URL: string | null = null

/** The owner's extensions page in the SeoMeow dashboard, on the channel's blog. */
export const DASHBOARD_EXTENSIONS_PATH = "/dashboard/extensions"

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
