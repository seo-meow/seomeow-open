// @vitest-environment happy-dom
/**
 * The list page with a long archive (a channel that has posted vacancies for years): open vacancies on
 * top, the archive behind "Показать архив (N)", a year filter, and 30 cards at a time.
 */
import { describe, expect, it } from "vitest"

import { FIXTURE_BLOG, FIXTURE_NOW } from "../src/fixtures.js"
import { jobsFromPost } from "../src/jobs.js"
import { fixturePosts } from "../src/fixtures.js"
import { noModel } from "../src/model.js"
import { renderIndex } from "../src/site.js"
import type { Job } from "../src/types.js"

async function manyJobs(): Promise<Job[]> {
  const post = fixturePosts().find((p) => p.slug.startsWith("201-"))!
  const [base] = (await jobsFromPost(post, { blog: FIXTURE_BLOG, channelName: "Демо", provider: noModel(), validDays: 30, now: FIXTURE_NOW })).jobs
  const out: Job[] = []
  // 40 open vacancies this year, 100 old ones over 2019-2023.
  for (let i = 0; i < 140; i++) {
    const open = i < 40
    const year = open ? 2026 : 2019 + (i % 5)
    const at = open ? new Date(FIXTURE_NOW.getTime() - i * 3_600_000).toISOString() : `${year}-06-${String((i % 27) + 1).padStart(2, "0")}T10:00:00.000Z`
    out.push({ ...base!, id: `${1000 - i}-role-${i}`, status: open ? "open" : "stale", posted_at: { value: at, source: "post_date" }, title: { value: `Роль ${i}`, source: "post" } })
  }
  return out
}

function load(html: string): void {
  const body = /<body([^>]*)>([\s\S]*)<\/body>/.exec(html)!
  const script = /<script>([\s\S]*?)<\/script>\s*<\/body>/.exec(html)![1]!
  document.body.setAttribute("data-store", /data-store="([^"]+)"/.exec(body[1]!)![1]!)
  document.body.innerHTML = body[2]!.replace(/<script>[\s\S]*?<\/script>/g, "")
  window.matchMedia = (() => ({ matches: false, addEventListener() {} })) as unknown as typeof window.matchMedia
  new Function(script)()
}
const visible = () => [...document.querySelectorAll<HTMLElement>("[data-list] > li")].filter((li) => !li.hidden)
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }))

describe("a long archive on the list page", () => {
  it("open first, 30 at a time; the archive toggle shows the old ones; a year filter reaches the archive", async () => {
    const html = renderIndex({ channelName: "Демо", blog: FIXTURE_BLOG, publicBase: "https://jobs.example", jobs: await manyJobs(), demo: true, provider: "rules", generatedAt: FIXTURE_NOW.toISOString() })
    expect(html).toContain("Показать архив (100)")
    expect(html).toContain("<h1>Вакансии Демо: 40 открытых, 100 в архиве</h1>")
    expect(html).toMatch(/data-chip="year"[\s\S]*data-value="2019"><span>2019<\/span><small>20<\/small>/)
    load(html)
    expect(visible()).toHaveLength(30)
    expect(visible().every((li) => li.dataset.status === "open")).toBe(true)
    const more = document.querySelector<HTMLButtonElement>("[data-more]")!
    expect(more.hidden).toBe(false)
    expect(more.textContent).toBe("Показать ещё 10 из 10")
    click(more)
    expect(visible()).toHaveLength(40)
    expect(more.hidden).toBe(true)
    // The archive: open ones still on top, then the old ones, 30 at a time.
    click(document.querySelector("[data-closed]")!)
    expect(document.querySelector("[data-count]")!.textContent).toBe("Найдено 140 вакансий")
    expect(visible()).toHaveLength(30)
    expect(visible()[0]!.dataset.status).toBe("open")
    click(document.querySelector("[data-closed]")!)
    // A year: its old vacancies, without pressing the archive toggle.
    const year = document.querySelector('[data-chip="year"]')!
    click(year.querySelector('button[data-value="2019"]')!)
    expect(document.querySelector("[data-count]")!.textContent).toBe("Найдено 20 вакансий")
    expect(visible().every((li) => li.dataset.year === "2019")).toBe(true)
  })
})

describe("a channel archive kept as text", () => {
  it("plain text becomes post content: lines, bare links and @names", async () => {
    const { textToContent } = await import("../src/telegram.js")
    const { toLines } = await import("../src/text.js")
    const lines = toLines(textToContent("Ищем юриста\nРезюме: @hr_team, https://example.com/job"))
    expect(lines.map((l) => l.text)).toEqual(["Ищем юриста", "Резюме: @hr_team, https://example.com/job"])
    expect(lines[1]!.links.map((k) => k.href)).toEqual(["https://t.me/hr_team", "https://example.com/job"])
  })

  it("a large saved copy is gzipped, read back, and the archive fills in older posts without pins or service lines", async () => {
    const { mkdtempSync, existsSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const { writeSnapshot, readSnapshot, mergeArchive, snapshotPosts } = await import("../src/snapshot.js")
    const dir = mkdtempSync(join(tmpdir(), "jobs-archive-"))
    const channel = { username: "demo", name: "Демо", description: "" }
    writeSnapshot(dir, "demo", { read_at: "2026-12-08T00:00:00.000Z", channel, posts: [] } as never)
    const big = "x".repeat(1200)
    const archive = [
      ...Array.from({ length: 1000 }, (_, i) => ({ id: i + 3, date: "2020-01-02", text: `Ищем бухгалтера ${big}` })),
      { id: 1, date: "2019-01-01", text: "Channel created" },
      { id: 2, date: "2019-01-01", text: "Зулия pinned «Ищем юриста»" },
    ]
    const r = mergeArchive("demo", archive, dir)
    expect(r.file.endsWith(".json.gz")).toBe(true)
    expect(existsSync(join(dir, "demo.json"))).toBe(false)
    const posts = snapshotPosts(readSnapshot("demo", dir)!.snapshot)
    expect(posts).toHaveLength(1000)
    expect(posts[0]!.slug).toBe("1002")
    expect(posts.at(-1)!.createdAt).toBe("2020-01-02T12:00:00.000Z")
    expect(() => mergeArchive("demo", [{ id: "x", date: "2020", text: "" } as never], dir)).toThrow(/archive/)
  })
})

describe("a post taken whole is named by its role", () => {
  it("the role after a hiring verb, in the nominative", async () => {
    const { roleTitle } = await import("../src/extract.js")
    const { textToContent } = await import("../src/telegram.js")
    const { toLines } = await import("../src/text.js")
    const title = (t: string) => roleTitle(toLines(textToContent(t)))?.value
    expect(title("#вакансия\nВ лабораторию нейрохимии требуется биохимик. Обязанности: анализ белков")).toBe("Биохимик")
    expect(title("Всем привет!\nИщут в IT-компанию юриста-международника. Пишите @hr")).toBe("Юрист-международник")
    expect(title("Всем привет! Как прошли выходные?")).toBeUndefined()
  })
})
