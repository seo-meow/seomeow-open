import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import type { RegistryIndex } from "@seomeow/sdk"
import { buildReport, num, readInsightsSnapshot, renderInsights, titleWith, views } from "../insights-demo/report.js"
import { parseFeedPage, parseViews } from "../insights-demo/snapshot.js"
import { buildDemos } from "../scripts/demos.js"

const snap = readInsightsSnapshot()
const html = renderInsights(snap)
const registry = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "registry", "index.json"), "utf8")) as RegistryIndex
const text = (h: string) => h.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;| /g, " ").replace(/\s+/g, " ")

describe("insights demo: t.me/s parsing", () => {
  it("reads id, date, views, format and the first line of a post", () => {
    const page = `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan/12">
<a class="tgme_widget_message_photo_wrap"></a><div class="tgme_widget_message_text js-message_text" dir="auto">Заголовок &amp; тема<br/>второй абзац</div>
<span class="tgme_widget_message_views">1.2K</span><time datetime="2026-10-21T10:00:00+00:00" class="time">10:00</time></div></div>
<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan/13"><div class="tgme_widget_message_roundvideo_player"></div>
<span class="tgme_widget_message_views">916</span><time datetime="2026-10-22T10:00:00+00:00"></time></div></div>`
    const [a, b] = parseFeedPage(page, "chan")
    expect(a).toMatchObject({ id: 12, url: "https://t.me/chan/12", views: 1200, format: "photo+text", first_line: "Заголовок & тема" })
    expect(b).toMatchObject({ id: 13, views: 916, format: "round", chars: 0 })
    expect(parseViews("abc")).toBeNull()
  })
})

describe("insights demo: the report", () => {
  const r = buildReport(snap)
  const t = text(html)

  it("first screen: one finding, three numbers from the snapshot, a connect button", () => {
    const from = new Date(snap.read_at).getTime() - 365 * 86_400_000
    const posts = snap.telegram.posts.filter((p) => new Date(p.date).getTime() >= from && p.views !== null)
    expect(r.posts.length).toBe(posts.length)
    expect(r.views).toBe(posts.reduce((s, p) => s + p.views!, 0))
    expect(r.best.views).toBe(Math.max(...posts.map((p) => p.views!)))
    const h1 = text(html.match(/<h1>([\s\S]*?)<\/h1>/)![1]!)
    expect(h1).toContain(`${r.daysSince} дней`)
    expect(h1).toContain(num(r.best.views!).replace(/\u00a0/g, " "))
    expect(t).toContain(num(r.views).replace(/\u00a0/g, " "))
    expect(t).toContain(`×${r.ratio.toFixed(1).replace(".", ",")}`)
    expect(html.match(/<a class="btn" href="\.\.\/\.\.\/#\/ext\/insights\?open=setup"/g)).toHaveLength(2)
    expect(html).toContain(`href="${snap.telegram.source}"`)
  })

  it("chart, top 3 cards with chips, search mockups, 3 ready edits", () => {
    expect(html).toMatch(/<svg class="chart"[^>]*role="img"[^>]*aria-label="Просмотры каждого поста/)
    expect(t).toContain(`${r.daysSince} дней без постов`)
    expect((html.match(/<li class="tp">/g) ?? []).length).toBe(3)
    expect(r.chips.length).toBeGreaterThanOrEqual(2)
    for (const tp of r.topics) for (const q of tp.queries) expect(snap.suggest.sets.some((s) => s.post_id === tp.post.id && s.suggestions.includes(q.text)), q.text).toBe(true)
    expect((html.match(/<div class="sbox"/g) ?? []).length).toBeGreaterThanOrEqual(1)
    expect((html.match(/<li class="st">/g) ?? []).length).toBe(3)
    expect(html).toMatch(/<del>[^<]+<\/del>/)
    expect(html).toContain("suggest.yandex.ru")
  })

  it("each step leans on a number or a query shown above it", () => {
    const above = text(html.slice(0, html.indexOf('id="steps"')))
    for (const s of r.steps) {
      const facts = [...s.basis.matchAll(/«([^»]+)»|(\d[\d ]*)/g)].map((m) => (m[1] ?? m[2]!).replace(/ /g, " "))
      expect(facts.length, s.basis).toBeGreaterThan(0)
      for (const f of facts) expect(above, f).toContain(f.trim())
    }
  })

  it("the locked search and AI block has no digits; no emoji, no long dashes, no external scripts", () => {
    const cab = html.match(/<section class="cab"[\s\S]*?<\/section>/)![0]
    expect(text(cab.replace(/style="[^"]*"/g, ""))).not.toMatch(/\d/)
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u)
    expect(t).not.toMatch(/[–—]/)
    expect(html).not.toMatch(/<script[^>]+src=/)
  })

  it("Russian plurals and title matching", () => {
    expect(views(721)).toBe("721 просмотр")
    expect(views(402)).toBe("402 просмотра")
    expect(views(837)).toBe("837 просмотров")
    expect(views(111)).toBe("111 просмотров")
    expect(titleWith("эмиграция из россии 2026", ["Глава 10 рассуждений для эмигрантов"])).toBeUndefined()
    expect(titleWith("эмиграция из россии", ["Эмиграция из России: глава 10"])).toBe("Эмиграция из России: глава 10")
  })
})

describe("insights demo: in the build and behind the button", () => {
  it("the manifest has one example, demo/insights/, and the demo build writes it", async () => {
    const ins = registry.extensions.find((e) => e.id === "insights")!
    expect(ins.examples?.map((e) => e.url)).toEqual(["demo/insights/"])
    const out = mkdtempSync(join(tmpdir(), "seomeow-insights-demo-"))
    try {
      const built = await buildDemos(out, { quiet: true })
      expect(built).toContain("insights")
      const file = join(out, "demo", "insights", "index.html")
      expect(existsSync(file)).toBe(true)
      expect(readFileSync(file, "utf8")).toBe(html)
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }, 60_000)
})
