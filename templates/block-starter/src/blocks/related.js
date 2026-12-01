/**
 * "Похожие посты": up to 3 posts that share a tag with the current post; latest posts when the
 * post has no tags. Links open in a new tab: a block frame cannot navigate the blog page.
 */
import { defineBlock } from "../lib/block.js"
import { html, safeHref, safeSrc } from "../lib/html.js"

const LIMIT = 3

const TEXT = {
  ru: { title: "Похожие посты", latest: "Свежие посты канала", empty: "Пока нечего показать." },
  en: { title: "Related posts", latest: "Latest posts", empty: "Nothing to show yet." },
}

export default defineBlock({
  id: "related",
  title: { ru: "Похожие посты", en: "Related posts" },
  slots: ["post-bottom", "sidebar"],
  minHeight: 280,

  async load({ api, post }) {
    const current = post ? await api.post(post) : null
    const picked = new Map()
    for (const tag of current?.tags ?? []) {
      const page = await api.postsByTag(tag.slug, 6)
      for (const p of page?.posts ?? []) {
        if (p.slug !== current.slug && !picked.has(p.slug)) picked.set(p.slug, { ...p, tag: tag.displayName })
        if (picked.size >= LIMIT) break
      }
      if (picked.size >= LIMIT) break
    }
    const byTag = picked.size > 0
    if (picked.size < LIMIT) {
      const latest = await api.posts(6)
      for (const p of latest?.posts ?? []) {
        if (p.slug !== current?.slug && !picked.has(p.slug)) picked.set(p.slug, p)
        if (picked.size >= LIMIT) break
      }
    }
    return {
      byTag,
      posts: [...picked.values()].map((p) => ({
        title: p.title || p.description || p.slug,
        url: api.postUrl(p.slug),
        image: api.asset(p.previewImage),
        tag: p.tag ?? "",
        date: p.lastModifiedAt,
      })),
    }
  },

  render({ data, lang }) {
    const t = TEXT[lang] ?? TEXT.ru
    const posts = data?.posts ?? []
    const date = (iso) => {
      try {
        return new Date(iso).toLocaleDateString(lang === "en" ? "en-US" : "ru-RU", { day: "numeric", month: "long" })
      } catch {
        return ""
      }
    }
    return html`<section class="rel" aria-label="${t.title}">
  <p class="sm-title">${data?.byTag ? t.title : t.latest}</p>
  ${posts.length === 0 ? html`<p class="sm-muted">${t.empty}</p>` : ""}
  <ul class="rel-grid">
    ${posts.map(
      (p) => html`<li><a class="rel-card" href="${safeHref(p.url)}" target="_blank" rel="noopener">
      ${p.image ? html`<img src="${safeSrc(p.image)}" alt="" loading="lazy">` : html`<span class="rel-noimg" aria-hidden="true"></span>`}
      <span class="rel-body"><span class="rel-t">${p.title}</span><span class="sm-muted">${p.tag ? html`${p.tag} · ` : ""}${date(p.date)}</span></span>
    </a></li>`,
    )}
  </ul>
</section>`
  },

  css: `
.rel .sm-title{margin-bottom:12px}
.rel-grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
@media (max-width:640px){.rel-grid{grid-template-columns:1fr}}
.rel-card{display:flex;flex-direction:column;height:100%;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:var(--bg);color:inherit;text-decoration:none;transition:box-shadow .2s cubic-bezier(.4,0,.2,1),transform .2s cubic-bezier(.4,0,.2,1)}
.rel-card:hover{box-shadow:0 10px 15px -3px rgba(0,0,0,.1);transform:translateY(-2px)}
.rel-card img,.rel-noimg{display:block;width:100%;aspect-ratio:1200/630;object-fit:cover;background:var(--surface)}
@media (max-width:640px){.rel-card{flex-direction:row}.rel-card img,.rel-noimg{width:112px;aspect-ratio:1;flex:none}}
.rel-body{display:flex;flex-direction:column;gap:4px;padding:12px}
.rel-t{font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
`,
})
