import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { validateManifestText, validateSettings } from "@seomeow/registry"
import registryIndex from "@seomeow/registry/index.json" with { type: "json" }
import {
  contentToText,
  createClient,
  EXTENSION_CATEGORIES,
  EXTENSION_KINDS,
  EXTENSION_STATUSES,
  type ExtensionManifest,
  type GetWithBody,
  type PostItem,
  type RegistryIndex,
  resolveUrl,
  SeoMeowError,
} from "@seomeow/sdk"
import { registerAvatarTools } from "./avatar.js"
import { type ChannelPolicy, guardedFetch, safeChannel, unsafeScaffoldDirectory } from "./guard.js"
import { z } from "zod"
import { ScaffoldError, scaffoldExtension } from "./scaffold.js"
import { extensionSetup, settingsDefaults } from "./setup.js"
import { embedSnippet } from "./snippet.js"

export const SERVER_NAME = "seomeow"
export const SERVER_VERSION = "0.1.0"

export interface SeoMeowMcpOptions {
  /** Custom fetch (tests). */
  fetch?: typeof fetch
  /** Transport for search (tests). */
  getWithBody?: GetWithBody
  /** Extension catalog. Default: registry/index.json bundled at build time. */
  registry?: RegistryIndex
  /** Directory of templates/extension. */
  templateDir: string
  /** @seomeow/sdk version spec for scaffolded projects (a `file:` path when run from the repo). */
  sdkDependency?: string
  /**
   * Extra blog hosts the channel tools may read besides *.seomeow.com (custom domains), lowercase,
   * exact match. The stdio entry reads them from SEOMEOW_MCP_ALLOWED_HOSTS. See guard.ts.
   */
  allowedHosts?: readonly string[]
  /**
   * The avatar extension's tools (avatar_find_posts, avatar_channel_report), in beta: off unless
   * true. The stdio entry turns them on with SEOMEOW_MCP_AVATAR=1.
   */
  avatar?: boolean
}

const MAX_TEXT = 20_000

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] })
const json = (value: unknown): CallToolResult => text(JSON.stringify(value, null, 2))
const fail = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true })

function clip(value: string, max = MAX_TEXT): string {
  return value.length > max ? `${value.slice(0, max)}\n…[truncated, ${value.length - max} more characters]` : value
}

/** Runs a tool body and turns failures into readable text instead of protocol errors. */
async function safely(what: string, run: () => Promise<CallToolResult> | CallToolResult): Promise<CallToolResult> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof SeoMeowError) {
      const hint =
        error.status === 404
          ? " Check the channel username (as in t.me/<username>) or the post slug (from list_posts or search_posts)."
          : ""
      return fail(`Could not ${what}: ${error.message}.${hint}`)
    }
    if (error instanceof ScaffoldError) return fail(`Could not ${what}: ${error.message}`)
    return fail(`Could not ${what}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const channelArg = z
  .string()
  .min(1)
  .describe(
    "Telegram channel username (e.g. Alexandr_Palchikov), a t.me link, or the blog URL (e.g. alexandr-palchikov.seomeow.com)."
  )

function postSummary(base: string, post: PostItem) {
  return {
    slug: post.slug,
    title: post.title ?? null,
    description: post.description ?? null,
    url: `${base}/post/${encodeURIComponent(post.slug)}`,
    image: post.previewImage ? resolveUrl(base, post.previewImage) : null,
    lastModifiedAt: post.lastModifiedAt,
    tags: post.tags.map((t) => t.displayName),
  }
}

function extensionCard(e: ExtensionManifest) {
  return { id: e.id, name: e.name, kind: e.kind, status: e.status, categories: e.categories, description: e.description }
}

export function createSeoMeowMcpServer(options: SeoMeowMcpOptions): McpServer {
  const registry = options.registry ?? (registryIndex as RegistryIndex)
  // The channel argument comes from the model, and a post can carry a prompt injection: the tools
  // only ever talk to SeoMeow blogs over https, redirects included (guard.ts).
  const policy: ChannelPolicy = { allowedHosts: options.allowedHosts ?? [] }
  const fetchImpl = guardedFetch(options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args)), policy)
  const client = (channel: string) =>
    createClient({ channel: safeChannel(channel, policy), fetch: fetchImpl, getWithBody: options.getWithBody })

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "SeoMeow turns Telegram channels into SEO-friendly blogs at https://<channel>.seomeow.com. " +
        "Channel tools read a channel's public blog (no key needed). Catalog tools describe SeoMeow extensions; " +
        "get_extension_setup explains how to turn an extension on for a channel and returns its settings schema; " +
        "draft_extension_settings checks a settings object before the owner applies it in the dashboard (MCP cannot change a channel today). " +
        "validate_manifest and scaffold_extension help build a new extension (from_id starts from a catalog extension); embed_snippet returns code to show a channel feed on a website. " +
        "Post pages live at <blog>/post/<slug>." +
        (options.avatar
          ? " Avatar tools (beta): avatar_find_posts finds the posts that answer a question about the channel (answer only from them, with links); avatar_channel_report computes themes, tone, evolution and post ideas from the posts."
          : ""),
    }
  )

  const readOnly = { readOnlyHint: true, openWorldHint: true } as const

  server.registerTool(
    "get_channel",
    {
      title: "Get channel",
      description:
        "Get a SeoMeow channel's public info: name, description, blog URL, Telegram link, subscriber count, avatar URL.",
      inputSchema: { channel: channelArg },
      annotations: readOnly,
    },
    ({ channel }) =>
      safely("get the channel", async () => {
        const c = client(channel)
        const info = await c.getChannel()
        return json({ ...info, image: info.image ? resolveUrl(info.baseLink || c.baseUrl, info.image) : null })
      })
  )

  server.registerTool(
    "list_posts",
    {
      title: "List posts",
      description:
        "List a channel's latest posts, newest first, with title, description, canonical URL, image and tags. " +
        "Optionally only posts with a tag (slug from list_tags) or only featured posts.",
      inputSchema: {
        channel: channelArg,
        page: z.number().int().min(0).optional().describe("Zero-based page. Default 0."),
        size: z.number().int().min(1).max(50).optional().describe("Posts per page, 1-50. Default 10."),
        tag: z.string().min(1).optional().describe("Tag slug from list_tags, e.g. 'seo'."),
        featured: z.boolean().optional().describe("Only featured posts (ignores page, size and tag)."),
      },
      annotations: readOnly,
    },
    ({ channel, page, size, tag, featured }) =>
      safely("list posts", async () => {
        const c = client(channel)
        const pageOptions = { page: page ?? 0, size: size ?? 10 }
        const result = featured
          ? await c.listFeaturedPosts()
          : tag
            ? await c.listPostsByTag(tag, pageOptions)
            : await c.listPosts(pageOptions)
        return json({
          blog: c.baseUrl,
          totalPosts: result.totalPosts,
          nextPage: result.nextPage ?? null,
          posts: result.posts.map((p) => postSummary(c.baseUrl, p)),
        })
      })
  )

  server.registerTool(
    "get_post",
    {
      title: "Get post",
      description:
        "Get one post as plain text with its canonical URL, dates, read time, tags, image alt texts and YouTube transcripts.",
      inputSchema: {
        channel: channelArg,
        slug: z.string().min(1).describe("Post slug from list_posts or search_posts, e.g. '42-my-first-post'."),
        include_resources: z
          .boolean()
          .optional()
          .describe("Include image alt texts and YouTube transcripts. Default true."),
      },
      annotations: readOnly,
    },
    ({ channel, slug, include_resources }) =>
      safely("get the post", async () => {
        const c = client(channel)
        const post = await c.getPost(slug)
        const resources = include_resources === false ? null : (await c.getPostResources(slug)).resources
        return json({
          slug: post.slug,
          url: c.postUrl(post.slug),
          title: post.title ?? null,
          description: post.description ?? null,
          createdAt: post.createdAt,
          lastModifiedAt: post.lastModifiedAt ?? null,
          readTimeMinutes: post.readTime,
          tags: post.tags.map((t) => t.displayName),
          image: post.previewImage ? c.assetUrl(post.previewImage) : null,
          isAdvertising: post.moderation.some((m) => m.type === "ADS" || m.type === "USER_ADS"),
          text: clip(contentToText(post.content)),
          resources: resources?.map((r) =>
            r.type === "ImageResource"
              ? { type: "image", alt: r.alt ?? null }
              : { type: "youtube", id: r.id, transcript: r.transcript ? clip(r.transcript, 8_000) : null }
          ),
        })
      })
  )

  server.registerTool(
    "search_posts",
    {
      title: "Search posts",
      description:
        "Full-text search in a channel's posts. Returns matching posts with highlighted fragments (matches in <em>) and URLs.",
      inputSchema: {
        channel: channelArg,
        query: z.string().min(1).describe("Search words, in the language of the channel."),
        page: z.number().int().min(0).optional().describe("Zero-based page. Default 0."),
        size: z.number().int().min(1).max(50).optional().describe("Results per page, 1-50. Default 10."),
      },
      annotations: readOnly,
    },
    ({ channel, query, page, size }) =>
      safely("search posts", async () => {
        const c = client(channel)
        const result = await c.searchPosts({ query, page: page ?? 0, size: size ?? 10 })
        return json({
          blog: c.baseUrl,
          nextPage: result.next ?? null,
          results: result.page.map((r) => ({
            slug: r.slug,
            title: r.title ?? null,
            url: c.postUrl(r.slug),
            lastModifiedAt: r.lastModifiedAt,
            highlights: r.highlights,
          })),
        })
      })
  )

  server.registerTool(
    "list_tags",
    {
      title: "List tags",
      description: "List a channel's tags (hashtags, cashtags and manual tags) with slugs usable in list_posts.",
      inputSchema: { channel: channelArg },
      annotations: readOnly,
    },
    ({ channel }) =>
      safely("list tags", async () => {
        const c = client(channel)
        const { tags } = await c.listTags()
        return json({ blog: c.baseUrl, tags: tags.map((t) => ({ ...t, url: `${c.baseUrl}/tags/${t.slug}` })) })
      })
  )

  server.registerTool(
    "list_extensions",
    {
      title: "List extensions",
      description:
        "List extensions in the SeoMeow catalog (built-in modules and third-party ones) with status stable, beta or planned. Filter by category, status, kind or a text query.",
      inputSchema: {
        category: z.enum(EXTENSION_CATEGORIES).optional().describe("seo, geo, crossposting, analytics, content or embed."),
        status: z.enum(EXTENSION_STATUSES).optional().describe("stable, beta or planned."),
        kind: z.enum(EXTENSION_KINDS).optional().describe("builtin, service or widget."),
        query: z.string().optional().describe("Text to look for in id, name or description."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ category, status, kind, query }) =>
      safely("list extensions", () => {
        const q = query?.trim().toLowerCase()
        const found = registry.extensions.filter(
          (e) =>
            (!category || e.categories.includes(category)) &&
            (!status || e.status === status) &&
            (!kind || e.kind === kind) &&
            (!q || [e.id, e.name, e.description.ru, e.description.en].some((s) => s.toLowerCase().includes(q)))
        )
        return json({ count: found.length, extensions: found.map(extensionCard) })
      })
  )

  server.registerTool(
    "get_extension",
    {
      title: "Get extension",
      description: "Get the full manifest of one catalog extension by id (from list_extensions).",
      inputSchema: { id: z.string().min(1).describe("Extension id, e.g. 'rss'.") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ id }) =>
      safely("get the extension", () => {
        const found = registry.extensions.find((e) => e.id === id)
        if (!found) {
          return fail(`No extension "${id}" in the catalog. Known ids: ${registry.extensions.map((e) => e.id).join(", ")}.`)
        }
        return json(found)
      })
  )

  server.registerTool(
    "validate_manifest",
    {
      title: "Validate manifest",
      description:
        "Check an extension manifest (extension.yaml as YAML or JSON text) against the SeoMeow schema. Returns 'valid' or a list of problems with field paths.",
      inputSchema: { manifest: z.string().min(1).describe("Full text of extension.yaml (YAML or JSON).") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ manifest }) =>
      safely("validate the manifest", () => {
        const result = validateManifestText(manifest)
        if (result.valid) return text(`Manifest is valid: ${result.manifest?.id} (${result.manifest?.kind}, ${result.manifest?.status}).`)
        return fail(`Manifest has ${result.errors.length} problem(s):\n${result.errors.map((e) => `- ${e}`).join("\n")}`)
      })
  )

  server.registerTool(
    "scaffold_extension",
    {
      title: "Scaffold extension",
      description:
        "Create a new extension project from the SeoMeow template in an empty directory: manifest (extension.yaml), a minimal Node webhook service that verifies signatures, a test and a README. Writes files to disk.",
      inputSchema: {
        directory: z.string().min(1).describe("Absolute path of a new or empty directory."),
        id: z.string().min(1).describe("Extension id: lowercase letters, digits, hyphens, e.g. 'post-digest'."),
        name: z.string().min(1).max(60).describe("Display name, e.g. 'Post digest'."),
        description_ru: z.string().min(10).max(500).optional().describe("What it does, in Russian."),
        description_en: z.string().min(10).max(500).optional().describe("What it does, in English."),
        author_name: z.string().min(1).optional().describe("Author or company name."),
        author_url: z.string().url().optional().describe("Author website (https)."),
        author_github: z
          .string()
          .regex(/^@?[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/)
          .optional()
          .describe("Author's GitHub login; the catalog shows its avatar."),
        kind: z.enum(["service", "widget"]).optional().describe("service (default) or widget."),
        from_id: z
          .string()
          .min(1)
          .optional()
          .describe("Start from this catalog extension (e.g. 'rss'): copies its manifest and sets forked_from. id must differ."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) =>
      safely("scaffold the extension", () => {
        const from = args.from_id === undefined ? undefined : registry.extensions.find((e) => e.id === args.from_id)
        if (args.from_id !== undefined && !from) {
          return fail(`No extension "${args.from_id}" in the catalog. Known ids: ${registry.extensions.map((e) => e.id).join(", ")}.`)
        }
        const unsafe = unsafeScaffoldDirectory(args.directory)
        if (unsafe) return fail(`Could not scaffold the extension: ${unsafe}`)
        const result = scaffoldExtension({
          directory: args.directory,
          id: args.id,
          name: args.name,
          descriptionRu: args.description_ru,
          descriptionEn: args.description_en,
          authorName: args.author_name,
          authorUrl: args.author_url,
          authorGithub: args.author_github,
          kind: args.kind,
          from,
          templateDir: options.templateDir,
          sdkDependency: options.sdkDependency,
        })
        const manifestStatus =
          result.manifestErrors.length === 0
            ? "extension.yaml passes the validator."
            : `extension.yaml needs fixes:\n${result.manifestErrors.map((e) => `- ${e}`).join("\n")}`
        return text(
          [
            `Created ${result.directory}:`,
            ...result.files.map((f) => `- ${f}`),
            "",
            manifestStatus,
            "",
            "Next: cd into the directory, npm install, npm test, npm start. Fill in extension.yaml, then open a PR to seo-meow/seomeow-open with registry/extensions/<id>/extension.yaml.",
          ].join("\n")
        )
      })
  )

  server.registerTool(
    "get_extension_setup",
    {
      title: "Get extension setup",
      description:
        "How a channel owner turns on and configures one catalog extension: plain-language steps, where to click in the SeoMeow dashboard, " +
        "the settings JSON Schema and its defaults. Read-only: MCP cannot change a channel yet, so walk the owner through the dashboard.",
      inputSchema: {
        id: z.string().min(1).describe("Extension id from list_extensions, e.g. 'rss'."),
        channel: channelArg.optional().describe("The owner's channel, to give exact links (dashboard, blog). Optional."),
        lang: z.enum(["ru", "en"]).optional().describe("Language of the steps. Default ru."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ id, channel, lang }) =>
      safely("get the extension setup", () => {
        const found = registry.extensions.find((e) => e.id === id)
        if (!found) {
          return fail(`No extension "${id}" in the catalog. Known ids: ${registry.extensions.map((e) => e.id).join(", ")}.`)
        }
        return json(extensionSetup(found, { channel, lang: lang ?? "ru" }))
      })
  )

  server.registerTool(
    "draft_extension_settings",
    {
      title: "Draft extension settings",
      description:
        "Check a settings object for one extension against the settings schema in its manifest. Returns the settings with defaults filled in, " +
        "ready to apply in the SeoMeow dashboard, or a list of problems with field paths. Changes nothing on the channel.",
      inputSchema: {
        id: z.string().min(1).describe("Extension id, e.g. 'translate'."),
        settings: z
          .record(z.string(), z.unknown())
          .describe("Settings object, e.g. {\"languages\": [\"en\", \"de\"]}. Field names come from get_extension_setup."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ id, settings }) =>
      safely("check the settings", () => {
        const found = registry.extensions.find((e) => e.id === id)
        if (!found) {
          return fail(`No extension "${id}" in the catalog. Known ids: ${registry.extensions.map((e) => e.id).join(", ")}.`)
        }
        if (!found.settings) {
          return text(`"${found.name}" (${id}) has no settings: turning it on is all it needs. See get_extension_setup for the steps.`)
        }
        const result = validateSettings(found.settings, settings)
        if (!result.valid) {
          const fields = Object.keys(settingsDefaults(found.settings, true)).join(", ")
          return fail(
            `Settings for ${id} have ${result.errors.length} problem(s):\n${result.errors.map((e) => `- ${e}`).join("\n")}\nKnown fields: ${fields}.`
          )
        }
        return json({
          id,
          valid: true,
          settings: result.settings,
          apply:
            found.status === "planned"
              ? "The extension is not live yet: keep these settings, they apply as soon as it launches."
              : found.status === "beta"
                ? "Beta: the settings form in the SeoMeow dashboard is launching. If Extensions does not show it for your channel yet, keep these settings and set them there once it does."
                : "Open the SeoMeow dashboard, Extensions, this extension, and set these values (or paste the JSON where the form offers it).",
        })
      })
  )

  server.registerTool(
    "embed_snippet",
    {
      title: "Embed snippet",
      description:
        "Get copy-paste code that shows a channel's latest posts on a website: script tag (plain HTML, Tilda, WordPress), web component, iframe (site builders without scripts) or a Next.js component.",
      inputSchema: {
        channel: channelArg,
        variant: z
          .enum(["script", "component", "iframe", "nextjs"])
          .optional()
          .describe("script (default), component, iframe or nextjs."),
        limit: z.number().int().min(1).max(20).optional().describe("Number of posts, 1-20. Default 5."),
        theme: z.enum(["light", "dark", "auto"]).optional().describe("Default auto (follows the system theme)."),
        lang: z.enum(["ru", "en"]).optional().describe("Widget language. Default ru."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ channel, variant, limit, theme, lang }) =>
      safely("build the snippet", () => {
        const v = variant ?? "script"
        const code = embedSnippet({ channel, variant: v, limit, theme, lang })
        const notes: Record<typeof v, string> = {
          script:
            "Paste where the feed should appear. Tilda: block T123 (HTML code). WordPress: Custom HTML block. The feed shows only while the channel has the embed extension on in the SeoMeow dashboard; off, it shows a link to the blog.",
          component: "Load the script once per page; put <seomeow-feed> anywhere.",
          iframe: "Host iframe.html and seomeow-embed.js from @seomeow/embed/dist on your server and replace YOUR-HOST.",
          nextjs: "Client component; the element registers in the browser only.",
        }
        return text(`${code}\n\n${notes[v]} The CDN URL works once @seomeow/embed is published to npm. Guide: docs/embed.md.`)
      })
  )

  if (options.avatar) registerAvatarTools(server, client, safely, channelArg)

  return server
}
