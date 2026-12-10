/**
 * Design proposals in docs/rfc: each one is built into the site (listed in site/src/docs.ts), linked
 * from the docs index, has the summary block and no long dashes. RFC 0002 also keeps the security
 * invariants and the parts the team has to decide on.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { renderMarkdown } from "../scripts/docs.js"
import { DOCS } from "../src/docs.js"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
const rfcDir = join(root, "docs", "rfc")
const files = readdirSync(rfcDir).filter((f) => /^\d{4}-.+\.md$/.test(f)).sort()

describe("docs/rfc", () => {
  it("has at least RFC 0001 and RFC 0002", () => {
    expect(files.map((f) => f.slice(0, 4))).toEqual(expect.arrayContaining(["0001", "0002"]))
  })

  for (const file of files) {
    const source = `docs/rfc/${file}`
    const text = readFileSync(join(rfcDir, file), "utf8")

    it(`${file}: built into the site as docs/rfc-${file.slice(0, 4)}.html and linked from the docs index`, () => {
      expect(DOCS.find((d) => d.source === source)?.slug).toBe(`rfc-${file.slice(0, 4)}`)
      expect(readFileSync(join(root, "docs", "README.md"), "utf8")).toContain(`](rfc/${file})`)
    })

    it(`${file}: summary block, no long dashes`, () => {
      for (const part of ["> **Что:**", "> **Дата:**", "> **Главное:**"]) expect(text, part).toContain(part)
      expect(text).not.toMatch(/[—–]/)
    })

    it(`${file}: renders with a title and a contents list`, () => {
      const { title, toc } = renderMarkdown(text, source, "ru", false)
      expect(title).toMatch(/^RFC \d{4}: /)
      expect(toc.length).toBeGreaterThan(2)
    })
  }

  it("RFC 0002 covers every security invariant, the threat actors, flags, stages and open decisions", () => {
    const text = readFileSync(join(rfcDir, "0002-developer-mode-and-runtime.md"), "utf8")
    for (const s of ["S1", "S2", "S3", "S4", "S5", "S6"]) expect(text, s).toContain(`| ${s}`)
    for (const actor of ["**A1**", "**A2**", "**A3**", "**A4**"]) expect(text, actor).toContain(actor)
    for (const section of ["## Путь разработчика за 60 секунд", "## Модель угроз", "## Модель данных", "## Набросок API", "## Флаги", "## Этапы", "## Что открыто, что в ядре", "## Открытые решения для Абрамова и Арсеньева"]) {
      expect(text, section).toContain(section)
    }
    // The iframe contract: never same-origin together with scripts, never top navigation or modals.
    const sandbox = text.match(/sandbox="([^"]+)"/)?.[1] ?? ""
    expect(sandbox).toContain("allow-scripts")
    expect(sandbox).not.toMatch(/allow-same-origin|allow-top-navigation|allow-modals/)
  })
})
