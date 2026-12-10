/**
 * The data model of the site-sync extension: the settings an owner chooses (the manifest's keys),
 * the webhook body a site receives, and the records the service keeps (what it delivered, and the
 * domain check).
 */
import type { WebhookEvent } from "@seomeow/sdk"

export type Delivery = "webhook" | "wordpress" | "api_pull" | "rss_pull"
export type PublishMode = "publish" | "draft"
export type IndexingMode = "keep" | "canonical_to_site" | "redirect_to_site"
export type VerificationMethod = "dns_txt" | "meta_tag"

/** Same keys as registry/extensions/site-sync/extension.yaml; a test keeps them in sync. */
export interface SiteSyncSettings {
  site_url?: string
  webhook_url?: string
  post_url_pattern?: string
  delivery: Delivery
  publish_mode: PublishMode
  seomeow_indexing: IndexingMode
  ownership_verification?: VerificationMethod
}

export type SyncAction = "created" | "edited" | "unpublished"

/** The post as the site receives it: everything needed to build a page without calling SeoMeow. */
export interface SyncedPost {
  id: string
  slug: string
  title: string
  description: string
  /** HTML built from the content tree (src/html.ts): safe tags only, absolute image URLs. */
  html: string
  /** Plain text of the post. */
  text: string
  /** The original content tree, for sites that render it themselves. */
  content: unknown
  tags: string[]
  created_at: string
  last_modified_at: string
  /** Absolute URL or null. */
  preview_image: string | null
  read_time_minutes: number
  /** The post page on the SeoMeow blog. */
  seomeow_url: string
  /** The post page on the owner's site, from `post_url_pattern`, when set. */
  site_url: string | null
}

/** `data` of a `post.changed` webhook event. */
export interface PostChangedData {
  action: SyncAction
  /** What the owner chose: publish right away or keep as a draft. */
  publish_mode: PublishMode
  blog_url: string
  /** Absent for `unpublished`: only `slug` and `id` are sent then. */
  post?: SyncedPost
  slug: string
  post_id: string
}

export type PostChangedEvent = WebhookEvent<PostChangedData>

/** One delivered post version, keyed by slug in the state file. */
export interface CursorEntry {
  postId: string
  channelId?: string
  lastModifiedAt: string
  /** sha256 of what the site receives (title, description, content, tags), to skip touch-only bumps. */
  hash: string
  eventId: string
  deliveredAt: string
  /** The page address the site answered with ({"url": ...}), if any. */
  siteUrl?: string
}

export interface VerificationState {
  /** The code the owner puts into a TXT record or a meta tag. Not a secret: it is published. */
  token: string
  host?: string
  method?: VerificationMethod
  verifiedAt?: string
}

/** One line of the delivery log (.data/deliveries.jsonl). Never holds the secret or the signature. */
export interface DeliveryLogEntry {
  at: string
  eventId: string
  slug: string
  action: SyncAction
  attempt: number
  outcome: "delivered" | "duplicate" | "retry" | "failed" | "skipped"
  status?: number
  ms?: number
  error?: string
  siteUrl?: string
  target: string
}
