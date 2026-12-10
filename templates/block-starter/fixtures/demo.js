/**
 * Offline data for `seomeow dev --fixtures` and the tests: a made-up demo channel in the shape of
 * the public API. No real channel, no real people.
 */

const cover = (hue, label) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},80%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},75%,42%)"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/><text x="80" y="540" font-family="Inter,Arial,sans-serif" font-size="72" font-weight="700" fill="#ffffff">${label}</text></svg>`,
  )}`

const tag = (slug, displayName) => ({ type: "HASHTAG", slug, displayName })
const TAGS = {
  growth: tag("growth", "#рост"),
  seo: tag("seo", "#seo"),
  ai: tag("ai", "#ии"),
  notes: tag("notes", "#заметки"),
}

const POSTS = [
  { n: 6, slug: "6-kak-kanal-nakhodyat-ii-assistenty", title: "Как канал находят ИИ-ассистенты", hue: 220, tags: [TAGS.ai, TAGS.seo] },
  { n: 5, slug: "5-pyat-idey-dlya-bloka-pod-postom", title: "Пять идей для блока под постом", hue: 260, tags: [TAGS.growth, TAGS.notes] },
  { n: 4, slug: "4-pochemu-blog-luchshe-lenty", title: "Почему блог читают дольше ленты", hue: 190, tags: [TAGS.seo, TAGS.growth] },
  { n: 3, slug: "3-zayavki-iz-bloga", title: "Заявки из блога без лишних сервисов", hue: 150, tags: [TAGS.growth] },
  { n: 2, slug: "2-teg-kak-rubrika", title: "Тег как рубрика: порядок в архиве", hue: 30, tags: [TAGS.notes, TAGS.seo] },
  { n: 1, slug: "1-pervyy-post", title: "Первый пост демо-канала", hue: 330, tags: [TAGS.notes] },
].map((p, i) => ({
  id: `00000000-0000-4000-8000-00000000000${p.n}`,
  slug: p.slug,
  title: p.title,
  description: `${p.title}. Демо-текст для офлайн-режима: так выглядит описание поста в публичном API.`,
  summary: `${p.title}.\n\nДемо-текст для офлайн-режима.`,
  previewImage: cover(p.hue, `#${p.n}`),
  lastModifiedAt: new Date(Date.UTC(2026, 10, 30 - i * 3, 9, 0, 0)).toISOString().replace(".000", ""),
  action: null,
  tags: p.tags,
  indexOverride: null,
}))

const paragraph = (text) => ({ type: "Paragraph", content: [{ type: "Text", text }] })

function details(post, i) {
  return {
    id: post.id,
    channelId: "00000000-0000-4000-8000-000000000000",
    slug: post.slug,
    createdAt: post.lastModifiedAt,
    lastModifiedAt: post.lastModifiedAt,
    previewImage: post.previewImage,
    title: post.title,
    description: post.description,
    content: {
      type: "Block",
      content: [
        { type: "Image", url: post.previewImage, id: String(i) },
        { type: "Paragraph", content: [{ type: "Bold", content: [{ type: "Text", text: post.title }] }] },
        paragraph("Это демо-канал для офлайн-режима seomeow dev --fixtures. Данные лежат в fixtures/demo.js, сеть не нужна."),
        paragraph("Под этим текстом стоит слот post-bottom. Твой блок появится там в изолированном iframe с другого происхождения."),
        { type: "Paragraph", content: [{ type: "Italic", content: [{ type: "Text", text: "Поправь src/blocks/*.js и сохрани: блок обновится сам." }] }] },
      ],
    },
    nextPost: POSTS[i - 1] ?? null,
    prevPost: POSTS[i + 1] ?? null,
    isShort: false,
    isFeatured: i === 0,
    readTime: 2,
    moderation: [],
    action: null,
    tags: post.tags,
    indexOverride: null,
  }
}

export const DEMO_FIXTURE_CHANNEL = "demo"

/** Map of API path -> response body, the same paths createApi() asks for. */
export function demoFixtures() {
  const map = new Map()
  map.set("/channel", {
    id: "00000000-0000-4000-8000-000000000000",
    name: "Демо-канал SeoMeow",
    description: "Канал для офлайн-режима: посты, теги и подписчики выдуманы.",
    tgLink: "https://telegram.org",
    tgChannelId: -1000000000000,
    tgChannelName: "demo",
    image: cover(250, "S"),
    baseLink: "https://demo.seomeow.com",
    subscribers: 1284,
    inviteLink: null,
  })
  map.set("/tags", { tags: Object.values(TAGS) })
  for (const size of [3, 6, 10, 20]) {
    map.set(`/posts?size=${size}`, { posts: POSTS.slice(0, size), totalPosts: POSTS.length, nextPage: null, prevPage: null })
  }
  POSTS.forEach((post, i) => map.set(`/posts/${encodeURIComponent(post.slug)}`, details(post, i)))
  for (const t of Object.values(TAGS)) {
    const tagged = POSTS.filter((p) => p.tags.some((x) => x.slug === t.slug))
    for (const size of [3, 6, 10]) {
      map.set(`/posts/by-tag/${t.slug}?size=${size}`, { posts: tagged.slice(0, size), totalPosts: tagged.length, nextPage: null, prevPage: null })
    }
  }
  return map
}
