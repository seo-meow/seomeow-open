/** Response types of the public SeoMeow API (`https://<channel>.seomeow.com/api/v1`). */

export type TagType = "HASHTAG" | "CASHTAG" | "OTHER"

export interface PublicChannelTag {
  type: TagType
  slug: string
  displayName: string
}

export interface ChannelInfo {
  id: string
  name: string
  description?: string
  /** Public Telegram link, e.g. `https://t.me/<username>`. */
  tgLink: string
  tgChannelId: number
  tgChannelName: string
  /** Avatar path relative to `baseLink`, e.g. `/cdn/c.jpg`. */
  image?: string
  /** Blog base URL, e.g. `https://<channel>.seomeow.com`. */
  baseLink: string
  subscribers: number
  inviteLink?: string | null
}

export interface PostAction {
  text: string
  link: string
}

export type IndexOverride = "INDEX" | "NOINDEX"

export interface PostItem {
  id: string
  slug: string
  title?: string
  description?: string
  summary: string
  /** Image path relative to the blog base URL, e.g. `/cdn/m/12/p.jpg`. */
  previewImage?: string | null
  lastModifiedAt: string
  action?: PostAction | null
  tags: PublicChannelTag[]
  indexOverride?: IndexOverride | null
}

export interface PostPage {
  posts: PostItem[]
  nextPage?: number | null
  prevPage?: number | null
  totalPosts: number
}

/** A node of the post content tree (Paragraph, Text, Bold, Image, TextLink, ...). */
export interface ContentNode {
  type: string
  text?: string
  url?: string
  content?: ContentNode[]
  [key: string]: unknown
}

export interface PostModeration {
  type: "ADS" | "TERMS_VIOLATION" | "USER_ADS"
  cause?: Record<string, string>
  metadata: Record<string, string>
}

export interface PostDetails {
  id: string
  channelId: string
  slug: string
  createdAt: string
  lastModifiedAt?: string
  previewImage?: string | null
  title?: string
  description?: string
  content: ContentNode
  nextPost?: PostItem | null
  prevPost?: PostItem | null
  isShort: boolean
  isFeatured: boolean
  /** Minutes. */
  readTime: number
  moderation: PostModeration[]
  action?: PostAction | null
  tags: PublicChannelTag[]
  indexOverride?: IndexOverride | null
}

export interface ImageResource {
  type: "ImageResource"
  id: string
  alt?: string | null
}

export interface YoutubeVideoResource {
  type: "YoutubeVideoResource"
  id: string
  transcript?: string | null
  content?: ContentNode | null
}

export interface PostResources {
  resources: (ImageResource | YoutubeVideoResource)[]
}

export interface TagList {
  tags: PublicChannelTag[]
}

export type DatePredicate =
  | { type: "After"; timestamp: string }
  | { type: "Before"; timestamp: string }
  | { type: "Between"; from: string; to: string }

export interface PostSearchFilter {
  createdAt?: DatePredicate
  lastModifiedAt?: DatePredicate
  isFeatured?: { type: "Is"; value: boolean }
  /** Posts must match every predicate. */
  tags?: ({ type: "Has"; tag: string } | { type: "HasNot"; tag: string })[]
}

export interface PostSearchQuery {
  query?: string
  filter?: PostSearchFilter
  page?: number
  size?: number
}

export interface SearchResult {
  id: string
  slug: string
  title?: string
  description?: string
  lastModifiedAt: string
  tags: PublicChannelTag[]
  /** Matched fragments; matches are wrapped in `<em>`. */
  highlights: string[]
}

export interface SearchResultPage {
  page: SearchResult[]
  next?: number | null
  prev?: number | null
}

export interface PageOptions {
  /** Zero-based page number. Default 0. */
  page?: number
  /** Page size. Default 20 on the server. */
  size?: number
}
