// @vitest-environment happy-dom
/**
 * The public demos and the review fixes: personal contacts masked in the saved copies and in a
 * showcase build, noindex and canonical on the demo address, model values checked against their
 * quote, a failed post read that keeps the earlier site, entity decoding, ?v=__proto__.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { main } from "../src/cli.js"
import { splitBlocks } from "../src/detect.js"
import { extractFields } from "../src/extract.js"
import { FIXTURE_BLOG, FIXTURE_NOW, fixtureBlogFetch, fixturePosts } from "../src/fixtures.js"
import { jobsFromPost } from "../src/jobs.js"
import { mergeReply, noModel } from "../src/model.js"
import { isPhone, leaks, maskContacts } from "../src/redact.js"
import { buildPortal } from "../src/service.js"
import { renderIndex, writeSite } from "../src/site.js"
import { readSnapshot } from "../src/snapshot.js"
import { decode } from "../src/telegram.js"
import { toLines } from "../src/text.js"

const dirs: string[] = []
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "seomeow-jobs-hard-"))
  dirs.push(d)
  return d
}
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]))
const none = { mobileRu: 0, phone: 0, personalEmail: 0, email: 0 }

describe("contacts masked", () => {
  it("phones in every spelling, e-mails and personal @names; the channel, bots and salaries stay", () => {
    const t = maskContacts(
      "Пишите +7 (926) 735-71-95, 8 916 510 39 74, +79313446826, +44 7387 900795 или wa.me/79161234567\nПочта ivan.petrov@gmail.com, hr@company.ru\nТГ @ivanov, @@AnnaBond_007, t.me/petrova, @hr_helper_bot, @execselect, t.me/addlist/abc\nЗарплата 150 000 - 200 000 руб, 89 000 – 120 000, 2019-2023",
      new Set(["execselect"]),
    )
    expect(t).toContain("+7 (•••) •••-••-95")
    expect(t).toContain("8 ••• ••• •• 74")
    expect(t).toContain("+7••••••••26")
    expect(t).toContain("wa.me/7••••••••67")
    expect(t).toContain("i•••@gmail.com")
    expect(t).toContain("h•••@company.ru")
    expect(t).toContain("@i•••,")
    expect(t).toContain("@@A•••")
    expect(t).toContain("t.me/p•••")
    expect(t).toContain("@hr_helper_bot")
    expect(t).toContain("@execselect")
    expect(t).toContain("t.me/addlist/abc")
    expect(t).toContain("150 000 - 200 000 руб, 89 000 – 120 000, 2019-2023")
    expect(leaks(t)).toEqual(none)
    // Masking twice changes nothing.
    expect(maskContacts(t, new Set(["execselect"]))).toBe(t)
    expect(isPhone("80 000 - 100 000")).toBe(false)
  })

  it("a masked e-mail or @name is still a contact for the parser", () => {
    const lines = toLines({ type: "Block", content: [{ type: "Text", text: "Резюме: i•••@gmail.com" }] })
    expect(lines[0]!.links).toEqual([{ text: "i•••@gmail.com", href: "mailto:i•••@gmail.com", kind: "email" }])
  })

  it("the saved copies in the repository have no phone or e-mail left", () => {
    for (const ch of ["execselect", "talients", "ZuliaLoikova"]) expect([ch, leaks(JSON.stringify(readSnapshot(ch)!.snapshot))]).toEqual([ch, none])
  })
})

describe("showcase build of the demo channels", () => {
  it("0 phones and e-mails, noindex everywhere, canonical on the demo address, no JobPosting, no apply button, a minimal jobs.json", async () => {
    const out = tmp()
    const lines: string[] = []
    const code = await main(["demo", "--source", "snapshot", "--showcase", "--public-root", "https://catalog.example/demo/jobs"], { SEOMEOW_JOBS_OUT: out, SEOMEOW_JOBS_REWRITE: "false" }, (s) => lines.push(s))
    expect(code, lines.join("\n")).toBe(0)
    for (const ch of ["execselect", "talients", "zulialoikova"]) {
      const dir = join(out, "demo", ch)
      const all = files(dir)
      const html = all.filter((f) => f.endsWith(".html"))
      expect(leaks(all.filter((f) => /\.(html|json|txt)$/.test(f)).map((f) => readFileSync(f, "utf8")).join("\n"))).toEqual(none)
      expect(existsSync(join(dir, "sitemap.xml"))).toBe(false)
      expect(existsSync(join(dir, "robots.txt"))).toBe(false)
      for (const f of html) {
        const page = readFileSync(f, "utf8")
        expect(page).toContain('<meta name="robots" content="noindex">')
        expect(page).toMatch(new RegExp(`<link rel="canonical" href="https://catalog\\.example/demo/jobs/${ch}/`))
        expect(page).not.toContain(".seomeow.com/jobs")
        expect(page).not.toContain('"@type":"JobPosting"')
        expect(page).not.toContain(">Откликнуться<")
        expect(page).not.toContain("sitemap.xml")
      }
      const index = readFileSync(join(dir, "index.html"), "utf8")
      expect(index).toMatch(/вакансии на дату снимка \d\d\.\d\d\.\d{4}/)
      const json = JSON.parse(readFileSync(join(dir, "jobs.json"), "utf8")) as { showcase: boolean; jobs: Record<string, unknown>[] }
      expect(json.showcase).toBe(true)
      for (const j of json.jobs) expect(Object.keys(j).every((k) => ["id", "url", "post", "status", "posted_at", "title", "company", "city", "format", "employment", "salary"].includes(k))).toBe(true)
      // A closed or stale vacancy: no post text, no quotes.
      const off = json.jobs.find((j) => j.status !== "open")
      if (off) {
        const page = readFileSync(join(dir, "vacancy", encodeURIComponent(String(off.id)), "index.html"), "utf8")
        expect(page).not.toContain("<blockquote>")
        expect(page).toContain("Текст поста здесь не показан: вакансия закрыта или устарела.")
      }
      const open = json.jobs.find((j) => j.status === "open")
      if (open) expect(readFileSync(join(dir, "vacancy", encodeURIComponent(String(open.id)), "index.html"), "utf8")).toMatch(/Открыта на дату снимка \d\d\.\d\d\.\d{4}/)
    }
  }, 120_000)
})

describe("the model: title, company, city and level must be words of their quote", () => {
  it("a value that is not in its quote is dropped with a warning, though the quote is in the post", () => {
    const post = fixturePosts().find((p) => p.slug.startsWith("202-"))!
    const designer = splitBlocks(toLines(post.content))[2]!
    const base = extractFields(designer.lines)
    const r = mergeReply(
      base,
      {
        title: { value: "Арт-директор", quote: "Дизайнер интерфейсов в Beta Studio" },
        company: { value: "Яндекс", quote: "в Beta Studio" },
        city: { value: "Москва", quote: "в Beta Studio" },
        level: { value: "Lead", quote: "Дизайнер интерфейсов" },
      },
      designer.text,
      [],
    )
    expect(r.fields.title).toEqual(base.title)
    expect(r.fields.company).toEqual(base.company)
    expect(r.fields.level).toEqual(base.level)
    expect(r.fields.city?.value).not.toBe("Москва")
    expect(r.warnings).toEqual(["title: dropped, the value is not in its quote", "company: dropped, the value is not in its quote", "level: dropped, the value is not in its quote", "city: dropped, the value is not in its quote"])
  })
})

describe("a post that fails to load", () => {
  it("keeps the earlier site whole and the CLI exits with 1", async () => {
    const out = tmp()
    const site = join(out, "site")
    const first = await buildPortal({ blog: FIXTURE_BLOG, provider: noModel(), outDir: site, fetch: fixtureBlogFetch(), now: FIXTURE_NOW, publicBase: "https://jobs.example" })
    expect(first.report.site_written).toBe(true)
    const before = files(site).sort()
    const jobsJson = readFileSync(join(site, "jobs.json"), "utf8")
    const ok = fixtureBlogFetch()
    const failing = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/v1/posts/201-")) throw new Error("socket hang up")
      return ok(input, init)
    }) as typeof fetch
    const second = await buildPortal({ blog: FIXTURE_BLOG, provider: noModel(), outDir: site, fetch: failing, now: FIXTURE_NOW, publicBase: "https://jobs.example" })
    expect(second.report.excluded.failed.map((f) => f.slug)).toEqual([expect.stringMatching(/^201-/)])
    expect(second.report.site_written).toBe(false)
    expect(files(site).sort()).toEqual(before)
    expect(readFileSync(join(site, "jobs.json"), "utf8")).toBe(jobsJson)
    const lines: string[] = []
    const code = await main(["build", "--channel", FIXTURE_BLOG], { SEOMEOW_JOBS_OUT: out, SEOMEOW_JOBS_REWRITE: "false" }, (s) => lines.push(s), { fetch: failing, now: FIXTURE_NOW })
    expect(code).toBe(1)
    expect(lines.join("\n")).toContain("not rewritten")
    expect(readFileSync(join(site, "jobs.json"), "utf8")).toBe(jobsJson)
  })

  it("writeSite replaces the old site only after the new one is written", () => {
    const dir = join(tmp(), "site")
    writeSite(dir, { channelName: "Демо", blog: FIXTURE_BLOG, publicBase: "https://jobs.example", jobs: [], demo: true, provider: "rules", generatedAt: FIXTURE_NOW.toISOString() })
    writeFileSync(join(dir, "marker"), "old")
    const broken = { channelName: "Демо", blog: FIXTURE_BLOG, publicBase: "https://jobs.example", jobs: [{ id: "x" }], demo: true, provider: "rules", generatedAt: FIXTURE_NOW.toISOString() } as never
    expect(() => writeSite(dir, broken)).toThrow()
    expect(readFileSync(join(dir, "marker"), "utf8")).toBe("old")
    expect(readdirSync(join(dir, "..")).filter((n) => n.includes(".new-"))).toEqual([])
  })
})

describe("entities", () => {
  it("a code point past U+10FFFF stays as written instead of throwing", () => {
    expect(decode("a&#99999999;b&#x110000;c&#128512;")).toBe("a&#99999999;b&#x110000;c\u{1F600}")
  })
})

describe("?v= on the list page", () => {
  it("__proto__ and constructor do not break the page script", async () => {
    const post = fixturePosts().find((p) => p.slug.startsWith("201-"))!
    const { jobs } = await jobsFromPost(post, { blog: FIXTURE_BLOG, channelName: "Демо", provider: noModel(), validDays: 30, now: FIXTURE_NOW })
    const html = renderIndex({ channelName: "Демо", blog: FIXTURE_BLOG, publicBase: "https://jobs.example", jobs, demo: true, provider: "rules", generatedAt: FIXTURE_NOW.toISOString() })
    const body = /<body([^>]*)>([\s\S]*)<\/body>/.exec(html)!
    const script = /<script>([\s\S]*?)<\/script>\s*<\/body>/.exec(html)![1]!
    window.matchMedia = (() => ({ matches: false, addEventListener() {} })) as unknown as typeof window.matchMedia
    for (const v of ["__proto__", "constructor", "toString"]) {
      history.replaceState(null, "", `/?v=${v}`)
      document.body.setAttribute("data-store", /data-store="([^"]+)"/.exec(body[1]!)![1]!)
      document.body.innerHTML = body[2]!.replace(/<script>[\s\S]*?<\/script>/g, "")
      expect(() => new Function(script)()).not.toThrow()
      expect(document.querySelector("[data-count]")!.textContent).toMatch(/^Найдено \d+/)
    }
  })
})
