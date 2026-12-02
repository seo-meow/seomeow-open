# SeoMeow block starter: instructions for AI assistants

> **What:** the contract and the rules for writing SeoMeow blog blocks in this project. Read by bolt.new (`agents.md`), Codex, Cursor and Claude Code (`CLAUDE.md` points here).
> **Date:** 2026-12-01.
> **Main point:** a block is a small server-rendered module that a SeoMeow blog shows in a sandboxed iframe in one of four slots. Write blocks only in `src/blocks/`, render only with `` html`...` ``, never touch the security files listed below.

## What a block is

A blog page (a public SeoMeow blog, `https://<channel>.seomeow.com`) has slots. A block is shown in a slot as an `<iframe>` with `sandbox="allow-scripts allow-forms allow-popups"` and no `allow-same-origin` (a window the block opens stays sandboxed too): the block document has an opaque origin, cannot read the page DOM, storage or cookies, cannot navigate the page, and can only ask for a new height. The block service (this project) renders the block document on the server and serves it with a strict CSP.

| Slot | Where | Max height |
|---|---|---|
| `site-header` | under the blog header | 120 px |
| `post-bottom` | under the post text | 1200 px |
| `sidebar` | side column (under the post on phones) | 1200 px |
| `site-footer` | footer | 1200 px |

At most 3 blocks per slot and 3 frames per page. There is no `head` slot.

## The contract: `defineBlock`

One block = one file in `src/blocks/`, listed in `src/blocks/index.js` (`export const BLOCKS = [...]`).

```js
import { defineBlock } from "../lib/block.js"
import { html, safeHref, safeSrc } from "../lib/html.js"

export default defineBlock({
  id: "month-posts",                                   // a-z, 0-9, hyphens; unique
  title: { ru: "Посты месяца", en: "Posts of the month" },
  slots: ["sidebar", "post-bottom"],                   // where it may stand
  minHeight: 200,                                      // px the page reserves before the frame loads
  async load({ api, post, slot, lang, env }) {         // server side: fetch data, return plain JSON
    const page = await api.posts(20)
    const since = Date.now() - 30 * 24 * 3600 * 1000
    return {
      posts: (page?.posts ?? [])
        .filter((p) => Date.parse(p.lastModifiedAt) >= since)
        .slice(0, 5)
        .map((p) => ({ title: p.title || p.slug, url: api.postUrl(p.slug), image: api.asset(p.previewImage) })),
    }
  },
  render({ data, post, slot, lang, state }) {          // server side: return html`...`
    const t = lang === "en" ? { title: "Posts of the month", empty: "No posts this month." } : { title: "Посты месяца", empty: "За месяц постов нет." }
    return html`<section class="sm-card">
  <p class="sm-title">${t.title}</p>
  ${data.posts.length === 0 ? html`<p class="sm-muted">${t.empty}</p>` : ""}
  <ul class="mp">${data.posts.map((p) => html`<li><a href="${safeHref(p.url)}" target="_blank" rel="noopener">${p.title}</a></li>`)}</ul>
</section>`
  },
  css: `.mp{margin:8px 0 0;padding-left:18px}.mp li{margin:4px 0}`, // inline <style>, gets the CSP nonce
  script: "",                                          // optional inline JS run inside the frame
  // async submit({ form, store, channel, post, env }) { return state } // optional form POST handler
})
```

- `load` runs on the server. Return only what `render` needs. Throwing is fine: readers get an empty block, dev shows the error.
- `render` runs on the server and returns `` html`...` ``. Every `${value}` is escaped. Use `safeHref(url)` for links and `safeSrc(url)` for images.
- `submit` handles a `<form method="post" action="">` inside the block (see `src/blocks/lead-form.js`). Validate everything, return a `state` object; `render` gets it as `state`. Leads are personal data: ask for consent, keep only what is needed.
- Texts: keep a `TEXT = { ru: {...}, en: {...} }` object, pick by `lang` (`"ru"` default).

## Public data: `api`

Read-only public API of the channel blog (`GET https://<channel>.seomeow.com/api/v1/...`). Nothing private is reachable.

| Call | Returns |
|---|---|
| `api.channel()` | `{ name, description, subscribers, image, tgLink, baseLink }` |
| `api.posts(size)` | `{ posts: [{ slug, title, description, previewImage, lastModifiedAt, tags }], totalPosts }` |
| `api.post(slug)` | full post: `{ slug, title, description, createdAt, lastModifiedAt, previewImage, tags, readTime, content, prevPost, nextPost }` |
| `api.postsByTag(tagSlug, size)` | like `posts`, filtered by tag |
| `api.tags()` | `{ tags: [{ slug, displayName }] }` |
| `api.asset(path)` | absolute URL for an image path from the API |
| `api.postUrl(slug)` | absolute URL of a post on the blog |

`post` in `load` is the current post slug (or `null`). There are no view counts in the public API: "best" or "popular" means latest, by tag, or picked by hand. Offline fixtures (`npm run dev:offline`, tests) have `posts` sizes 3, 6, 10, 20 and `postsByTag` sizes 3, 6, 10.

## Rules (security)

- Only `` html`...` `` templates. Never build HTML with string concatenation, never call `raw()` on data, no `on*=` attributes (the CSP blocks inline handlers anyway; use `script`).
- No external scripts, styles, fonts or iframes: the block CSP allows only its own inline `<style>`/`<script>` with a nonce and images from the channel blog. No `fetch` from the browser except back to this service.
- No access to the parent page: no `parent.document`, `top.location`, `localStorage`, cookies. Links open in a new tab: `target="_blank" rel="noopener"`.
- No secrets in code. Settings and keys come from environment variables (`env` in `load` and `submit`; `wrangler.jsonc` vars or the Vercel dashboard). Never put `env` values into `render` output.
- Do not change the security files: `src/lib/frame-contract.js`, `src/lib/headers.js`, `src/lib/safe-fetch.js`, `src/lib/single-origin.js`, `src/app.js`, `dev/host.js`. If a task seems to need it, say so instead of editing.
- No emoji in code, texts or commits.

## Check

```bash
npm run dev           # preview http://localhost:4300: a real public blog with the blocks in the slots
npm run dev:offline   # the same without network (fixtures/demo.js)
npm test              # contract, CSP, SSRF, blocks, dev server
npm run build         # renders every block in every slot and checks the headers
```

In the preview: tick "Показать слоты" (Show slots), pick the blocks per slot in "Блоки в слотах", switch theme and language. Saving a file reloads the frames. Dev form posts land in `.data/leads.jsonl` ("Заявки в dev").

## Deploy

- Cloudflare Workers: `npm run deploy:cloudflare` (after `npx wrangler login`), set `SEOMEOW_CHANNEL` in `wrangler.jsonc`; leads need a KV binding `LEADS`.
- Vercel: import the `templates/block-starter` folder, set `SEOMEOW_CHANNEL`.
- Both serve `GET /block/<id>` (the frame document) and `/.well-known/seomeow-extension.yaml`.

## Style

Use the base classes and tokens every block document already has: `.sm-card`, `.sm-title`, `.sm-muted`, `.sm-btn`, CSS variables `--bg --surface --border --text --muted --heading --cta --cta-hover --link --radius` (14px). Light and dark themes come for free when you use the variables; never hard-code colors. Keep it calm and short: one heading, one action, readable on a 360 px phone.
