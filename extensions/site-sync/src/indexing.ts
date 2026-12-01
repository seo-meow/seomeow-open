/**
 * The indexing plan: for each delivered post, what the SeoMeow blog should do with its own page
 * under `seomeow_indexing`. This service only computes and prints the plan; the blog does not
 * apply it yet (canonical and 301 live in the private blogs repo: the next step, see
 * docs/extensions/site-sync.md).
 *
 * The rule it encodes: `keep` unless (1) the domain check passed for the host of `site_url`,
 * (2) the post's page is on that host, and (3) that page answered 200 just now. Only then
 * `canonical_to_site` or `redirect_to_site` applies to that one post.
 */
import { postUrl } from "@seomeow/sdk"

import { type Lookup, pinnedRequest, type PinnedResponse } from "./net.js"
import { sitePostUrl } from "./settings.js"
import type { Installation } from "./state.js"
import type { IndexingMode } from "./types.js"

export interface PostPlan {
  slug: string
  seomeow_url: string
  site_url: string | null
  page_status: number | null
  effective: IndexingMode
  reason: string
  /** What the blog would put on its page: a canonical link, a 301, or nothing. */
  blog_output: string
}

export async function indexingPlan(
  installation: Installation,
  blogUrl: string,
  deps: { get?: (url: string) => Promise<PinnedResponse>; lookup?: Lookup } = {},
): Promise<{ mode: IndexingMode; verifiedHost: string | null; posts: PostPlan[] }> {
  const settings = installation.settings()
  const v = installation.verification()
  const siteHost = settings.site_url ? new URL(settings.site_url).host : null
  const verifiedHost = v?.verifiedAt && v.host && v.host === siteHost ? v.host : null
  const get = deps.get ?? ((u: string) => pinnedRequest({ method: "GET", url: u, allowLocal: installation.options.allowLocal, lookup: deps.lookup, maxBytes: 1024 }))
  const posts: PostPlan[] = []
  for (const [slug, entry] of Object.entries(installation.cursor())) {
    const seomeow_url = postUrl(blogUrl, slug)
    const site_url = entry.siteUrl ?? sitePostUrl(settings, slug)
    const plan = (effective: IndexingMode, reason: string, page_status: number | null = null): PostPlan => ({
      slug,
      seomeow_url,
      site_url,
      page_status,
      effective,
      reason,
      blog_output:
        effective === "canonical_to_site"
          ? `<link rel="canonical" href="${site_url}">; leaves sitemap.xml, llms.txt, IndexNow`
          : effective === "redirect_to_site"
            ? `301 Location: ${site_url}; leaves sitemap.xml, llms.txt, IndexNow`
            : `<link rel="canonical" href="${seomeow_url}"> (unchanged)`,
    })
    if (settings.seomeow_indexing === "keep") {
      posts.push(plan("keep", "seomeow_indexing is keep"))
      continue
    }
    if (!verifiedHost) {
      posts.push(plan("keep", siteHost ? `domain ${siteHost} not verified: npm run cli -- verify check` : "site_url is not set"))
      continue
    }
    if (!site_url) {
      posts.push(plan("keep", "no page address: the site did not answer with {url} and post_url_pattern is not set"))
      continue
    }
    if (new URL(site_url).host !== verifiedHost) {
      posts.push(plan("keep", `page ${site_url} is not on the verified host ${verifiedHost}`))
      continue
    }
    let status: number | null = null
    try {
      status = (await get(site_url)).status
    } catch (e) {
      posts.push(plan("keep", `page did not answer: ${(e as Error).message}`))
      continue
    }
    if (status !== 200) {
      posts.push(plan("keep", `page answered ${status}, not 200`, status))
      continue
    }
    posts.push(plan(settings.seomeow_indexing, "domain verified and the page answers 200", status))
  }
  return { mode: settings.seomeow_indexing, verifiedHost, posts }
}
