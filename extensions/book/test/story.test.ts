import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { contentToText, type PostDetails } from "@seomeow/sdk"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { main } from "../src/cli.js"
import { checkEdit, distance, editableLeaves, editPost, isProfane, stripProfanity, typoOnly } from "../src/edit.js"
import { FIXTURE_BLOG, fixtureBlogFetch, fixtureGetWithBody, fixturePosts } from "../src/fixtures.js"
import { mockProvider, type Provider } from "../src/providers.js"
import { BookService } from "../src/service.js"
import { fileStore, Installation } from "../src/state.js"
import { checkStoryPlan, loadStoryPlan, planStory, sentences, shortDash, StoryError, storyItems, type StoryPlanFile, storyPrompt } from "../src/story.js"
import { readZip } from "../src/zip.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "book-story-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const NOW = () => new Date("2026-12-08T10:00:00Z")

/** The four posts of the made-up blog that go into a book (ads and hidden posts left out), oldest first. */
const bookPosts = () => fixturePosts().filter((p) => !p.moderation?.length)
const textsOf = (posts: PostDetails[]) => posts.map((p) => `${p.title ?? ""}\n${contentToText(p.content)}`)

/** A valid arc over the four posts: the latest post (id 3) is the hook, so the order is not by date. */
const ARC = {
  book_title: "Двадцать четыре книги",
  chapters: [
    { stage: "setup", title: "Код вместо слов", bridge: "Автор начинает не с того, с чего принято. С кода — и с адреса для писем.", posts: [3] },
    { stage: "rising", title: "Цифры не врут", bridge: "Потом в ход идут цифры: 24 книги за год.", posts: [1] },
    { stage: "turn", title: "Удалить лишнее", bridge: "И тут выясняется, что главное - удалять.", posts: [2] },
    { stage: "resolution", title: "С чего все началось", bridge: "А началось все с первого поста.", posts: [0] },
  ],
}

/** A stub model: the story prompt gets `plan`, editing gets `edit` applied to every fragment. */
function stub(o: { plan?: (attempt: number) => unknown; edit?: (s: string) => string } = {}): Provider & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = []
  let planCalls = 0
  return {
    id: "test",
    model: "test-model",
    demo: false,
    calls,
    async complete(system, user) {
      calls.push({ system, user })
      if (system.includes("story arc")) return JSON.stringify((o.plan ?? (() => ARC))(planCalls++))
      return JSON.stringify((JSON.parse(user) as string[]).map(o.edit ?? ((s) => s)))
    },
  }
}

function service(provider: Provider, extra: Partial<ConstructorParameters<typeof BookService>[0]> = {}) {
  const installation = new Installation(fileStore(join(dir, "state.json")), NOW)
  installation.enable()
  installation.set("formats", "epub,pdf")
  installation.set("structure", "story")
  installation.set("editing", "typos")
  return new BookService({ blog: FIXTURE_BLOG, installation, provider, outDir: join(dir, "out"), fetch: fixtureBlogFetch(), getWithBody: fixtureGetWithBody(), chrome: null, now: NOW, ...extra })
}

const epub = () => readZip(readFileSync(join(dir, "out", "book.epub")))
const file = (name: string) => epub().find((e) => e.name === name)!.data.toString("utf8")

describe("story plan: the arc is checked", () => {
  const posts = bookPosts()
  const input = { items: storyItems(posts), texts: textsOf(posts), minPosts: 4 }

  it("accepts a setup -> rising -> turn -> resolution arc", () => {
    expect(checkStoryPlan(ARC, input)).toBeNull()
  })

  it("rejects a broken arc: wrong order, a missing stage, not opening on the hook", () => {
    const swap = { chapters: [ARC.chapters[0], ARC.chapters[2], ARC.chapters[1], ARC.chapters[3]] }
    expect(checkStoryPlan(swap, input)).toMatch(/stage rising after turn/)
    const noTurn = { chapters: [ARC.chapters[0], ARC.chapters[1], { ...ARC.chapters[1], posts: [2] }, ARC.chapters[3]] }
    expect(checkStoryPlan(noTurn, input)).toBe("stages missing: turn")
    const late = { chapters: [{ ...ARC.chapters[0], stage: "rising" }, ...ARC.chapters.slice(1)] }
    expect(checkStoryPlan(late, input)).toBe("the book must open with the setup (the hook)")
    expect(checkStoryPlan({ chapters: ARC.chapters.slice(0, 3) }, input)).toMatch(/at least 4 chapters/)
  })

  it("bridges: at most 2 sentences, nothing invented (no number that is not in a chosen post)", () => {
    const long = structuredClone(ARC)
    long.chapters[1]!.bridge = "Первое. Второе! Третье?"
    expect(checkStoryPlan(long, input)).toMatch(/the bridge has 3 sentences/)
    const invented = structuredClone(ARC)
    invented.chapters[1]!.bridge = "Потом в ход идут цифры: 300 книг за год."
    expect(checkStoryPlan(invented, input)).toMatch(/number 300, which no chosen post has/)
    const empty = structuredClone(ARC)
    empty.chapters[2]!.bridge = ""
    expect(checkStoryPlan(empty, input)).toMatch(/no bridge/)
  })

  it("posts: known ids, each at most once, enough of them", () => {
    const twice = structuredClone(ARC)
    twice.chapters[1]!.posts = [3]
    expect(checkStoryPlan(twice, input)).toBe("post 3 is in two chapters")
    const unknown = structuredClone(ARC)
    unknown.chapters[1]!.posts = [9]
    expect(checkStoryPlan(unknown, input)).toBe("unknown post id 9")
    expect(checkStoryPlan(ARC, { ...input, minPosts: 4, items: [...input.items, { ...input.items[0]!, id: 4 }] })).toBeNull()
    expect(checkStoryPlan(ARC, { ...input, minPosts: 5, items: [...input.items, { ...input.items[0]!, id: 4 }] })).toMatch(/only 4 posts/)
  })

  it("sentences and dashes: an ellipsis ends a sentence, a long dash becomes a short hyphen", () => {
    expect(sentences("Раз. Два…  Три")).toHaveLength(3)
    expect(sentences("Например, 1.5 млн - это много.")).toHaveLength(1)
    expect(shortDash("С кода — и с адреса")).toBe("С кода - и с адреса")
  })

  it("the model sees titles, dates, tags and excerpts, never the full text", () => {
    const long = { ...posts[0]!, content: { type: "Block", content: [{ type: "Paragraph", content: [{ type: "Text", text: `Начало. ${"слово ".repeat(400)}КОНЕЦ` }] }] } } as PostDetails
    const [item] = storyItems([long])
    expect(item!.excerpt.length).toBeLessThanOrEqual(400)
    expect(item!.excerpt).not.toContain("КОНЕЦ")
    expect(Object.keys(item!).sort()).toEqual(["chars", "date", "excerpt", "id", "tags", "title"])
    expect(storyPrompt("ru", { minPosts: 4, maxPosts: 9 })).toMatch(/never invent/i)
  })

  it("a bad plan is retried once with the reason, a second bad plan stops the build", async () => {
    const bad = structuredClone(ARC)
    bad.chapters[0]!.bridge = "Один. Два. Три."
    const p = stub({ plan: (n) => (n === 0 ? bad : ARC) })
    const plan = await planStory(posts, "ru", p, { minPosts: 4 })
    expect(plan.chapters.map((c) => c.stage)).toEqual(["setup", "rising", "turn", "resolution"])
    expect(p.calls[1]!.user).toContain("the bridge has 3 sentences")
    await expect(planStory(posts, "ru", stub({ plan: () => bad }), { minPosts: 4 })).rejects.toBeInstanceOf(StoryError)
    await expect(planStory(posts, "ru", mockProvider())).rejects.toThrow(/needs a model/)
  })
})

describe("story book: built with a stub model", () => {
  it("opens on the hook, keeps the model's order, shows bridges as the editor's, contents at the end", async () => {
    const p = stub()
    const r = await service(p).build({ confirm: true })
    expect(r.plan.method).toBe("story-model")
    expect(r.plan.chapters.map((c) => [c.stage, c.title])).toEqual([
      ["setup", "Код вместо слов"],
      ["rising", "Цифры не врут"],
      ["turn", "Удалить лишнее"],
      ["resolution", "С чего все началось"],
    ])
    const ch1 = file("OEBPS/ch-001.xhtml")
    expect(ch1).toContain("Код и контакты") // the latest post opens the book
    expect(ch1).toContain('<aside class="bridge" epub:type="preamble"><p class="label">От редактора</p><p>Автор начинает не с того, с чего принято. С кода - и с адреса для писем.</p></aside>')
    const opf = file("OEBPS/content.opf")
    expect(opf.indexOf('idref="ch4"')).toBeLessThan(opf.indexOf('idref="nav"'))
    const html = readFileSync(join(dir, "out", "book.html"), "utf8")
    expect(html.indexOf("Код вместо слов</h1>")).toBeLessThan(html.indexOf("Содержание</h1>"))
    expect(html).toContain("<title>Двадцать четыре книги</title>")
    const saved = JSON.parse(readFileSync(join(dir, "out", "story-plan.json"), "utf8")) as StoryPlanFile
    expect(saved.model).toBe("test-model")
    expect(saved.chapters[0]!.posts).toEqual(["7-kod-i-kontakty"])
    expect(file("OEBPS/colophon.xhtml")).toContain("Сюжетный режим: порядок глав, их названия и связки «От редактора» предложены моделью test-model")
  })

  it("post texts stay the author's: typo fixes pass, a rewrite is refused fragment by fragment", async () => {
    // The model fixes a doubled space (allowed) and rewrites one sentence (refused).
    const p = stub({ edit: (s) => s.replace("Здесь  я", "Здесь я").replace("Совет первый: пишите каждый день.", "Первое правило: творите ежедневно.") })
    const r = await service(p).build({ confirm: true })
    const all = epub().filter((e) => /ch-\d+\.xhtml$/.test(e.name)).map((e) => e.data.toString("utf8")).join("\n")
    expect(all).toContain("Здесь я пишу")
    expect(all).toContain("Совет первый: пишите каждый день.")
    expect(all).not.toContain("творите")
    expect(r.edit_notes.find((n) => n.slug === "6-tri-soveta")!.reason).toMatch(/kept as written: .*more than a typo fix/)
  })

  it("a saved plan rebuilds the same book with no model call; --plan story without a model or a plan stops", async () => {
    await service(stub()).build({ confirm: true })
    const saved = readFileSync(join(dir, "out", "story-plan.json"), "utf8")
    writeFileSync(join(dir, "plan.json"), saved)
    const out: string[] = []
    const env = { SEOMEOW_BOOK_OUT: join(dir, "o"), SEOMEOW_BOOK_STATE: join(dir, "state.json") }
    const code = await main(["build", "--source", "fixture", "--story-plan", join(dir, "plan.json"), "--out", join(dir, "again")], env, (s) => out.push(s), { chrome: null, provider: mockProvider() })
    expect(code, out.join("\n")).toBe(0)
    expect(out.join("\n")).toContain("(story-file)")
    expect(JSON.parse(readFileSync(join(dir, "again", "story-plan.json"), "utf8"))).toEqual(JSON.parse(saved))
    expect(readFileSync(join(dir, "again", "book.html"), "utf8")).toContain("предложены моделью test-model и проверены редактором")
    const out2: string[] = []
    const code2 = await main(["build", "--source", "fixture", "--plan", "story", "--out", join(dir, "third")], env, (s) => out2.push(s), { chrome: null, provider: mockProvider() })
    expect(code2).toBe(1)
    expect(out2.join("\n")).toContain("story plan: the story plan needs a model")
    expect(existsSync(join(dir, "third"))).toBe(false)
  })

  it("a saved plan is checked like a model plan", () => {
    const posts = bookPosts()
    const file: StoryPlanFile = { chapters: ARC.chapters.map((c) => ({ ...c, stage: c.stage as "setup", posts: c.posts.map((i) => posts[i]!.slug) })) }
    expect(loadStoryPlan(file, posts).chapters[0]!.posts[0]!.slug).toBe("7-kod-i-kontakty")
    expect(() => loadStoryPlan({ chapters: [...file.chapters].reverse() }, posts)).toThrow(/open with the setup/)
    expect(() => loadStoryPlan({ chapters: [{ ...file.chapters[0]!, posts: ["no-such-post"] }, ...file.chapters.slice(1)] }, posts)).toThrow(/not in the selection/)
  })

  it("--exclude-words keeps posts out before any plan or model; only the count is reported", async () => {
    // Story: with post 1 out, three posts are left and the plan stops before calling the model.
    const p = stub()
    await expect(service(p, { excludeWords: ["ПЕРВЫЙ ПОСТ"] }).build({ confirm: true })).rejects.toThrow(/at least 4 posts, found 3/)
    expect(p.calls).toEqual([])
    // Any structure: the post is not in the book, the report has the count and not the word.
    const installation = new Installation(fileStore(join(dir, "s2.json")), NOW)
    installation.enable()
    installation.set("formats", "epub")
    const r = await new BookService({ blog: FIXTURE_BLOG, installation, provider: mockProvider(), outDir: join(dir, "out"), fetch: fixtureBlogFetch(), getWithBody: fixtureGetWithBody(), chrome: null, now: NOW, excludeWords: ["@demo_author"] }).build()
    expect(r.excluded_by_words).toBe(1)
    expect(r.plan.chapters.reduce((n, c) => n + c.posts, 0)).toBe(3)
    expect(readFileSync(join(dir, "out", "report.json"), "utf8")).not.toContain("demo_author")
  })
})

describe("typos only: the words stay the author's", () => {
  it("accepts spelling fixes, swaps, splits, doubled words and a missing short word", () => {
    expect(typoOnly("я жаьт буду", "я жать буду")).toBeNull()
    expect(typoOnly("передвежения", "передвижения")).toBeNull()
    expect(typoOnly("както так", "как-то так")).toBeNull()
    expect(typoOnly("помогает помогает людям", "помогает людям")).toBeNull()
    expect(typoOnly("работаю проектом", "работаю над проектом")).toBeNull()
    expect(distance("жаьт", "жать")).toBe(1)
  })

  it("refuses synonyms, new words and dropped words", () => {
    expect(typoOnly("я сделал это", "я сотворил это")).toMatch(/more than a typo fix/)
    expect(typoOnly("хреновый английский", "плохой английский")).toMatch(/more than a typo fix/)
    expect(typoOnly("это важно", "это очень важно")).toMatch(/words were added/)
    expect(typoOnly("это очень важно", "это важно")).toMatch(/words were removed/)
  })

  it("obscene words: removal or a mild word in their place passes, keeping one does not", () => {
    expect(typoOnly("я проебываюсь опять", "я лажаю опять")).toBeNull()
    expect(typoOnly("Тузику вообще похер, что", "Тузику вообще пофиг, что")).toBeNull()
    expect(typoOnly("хуле тут думать", "тут думать")).toBeNull()
    expect(typoOnly("это пиздец полный", "это пиздец полный.")).toBeNull() // unchanged words: stripProfanity runs after
    expect(typoOnly("это пиздец", "это охуенно")).toMatch(/obscene word is still there/)
    expect(stripProfanity("Тузику вообще похер, что ты там себе придумал.")).toBe("Тузику вообще, что ты там себе придумал.")
    for (const w of ["проебываюсь", "хуле", "херачу", "похер", "херим", "охуенно", "бля", "овердохера"]) expect(isProfane(w), w).toBe(true)
    for (const w of ["психует", "небо", "хлебать", "Херсон", "херес", "победа", "себе", "требует", "хулиган", "хреновый"]) expect(isProfane(w), w).toBe(false)
  })

  it("the typos mode never lets an obscene word through, even when the model fails", async () => {
    const tree = { type: "Block", content: [{ type: "Paragraph", content: [{ type: "Text", text: "Вообще похер на это, сказал я." }] }] }
    const failing: Provider = { id: "x", model: "x", demo: false, complete: async () => "not json" }
    const out = await editPost(tree, "typos", failing, "ru", { left: 10_000 })
    expect(editableLeaves(tree)[0]!.text).toBe("Вообще на это, сказал я.")
    expect(out.changed).toBe(1)
    const demoTree = { type: "Block", content: [{ type: "Text", text: "Ну  бля, опять." }] }
    await editPost(demoTree, "typos", mockProvider(), "ru", { left: 0 })
    expect(editableLeaves(demoTree)[0]!.text).toBe("Ну, опять.")
    expect(checkEdit(["За 24 дня"], ["За 25 дней"], "typos")).toBe("numbers changed")
  })
})

describe("stripProfanity touches only what it removes", () => {
  it("keeps capitals and spaces elsewhere; a cut at a sentence start passes the capital on", () => {
    expect(stripProfanity("воспитательная гос. пропаганда, увидимся :)")).toBe("воспитательная гос. пропаганда, увидимся :)")
    expect(stripProfanity("Хорошо. Бля, опять дождь.")).toBe("Хорошо. Опять дождь.")
    expect(stripProfanity("Бля, опять.")).toBe("Опять.")
    expect(stripProfanity("Нахер не нужно. Ок")).toBe("Не нужно. Ок")
    expect(stripProfanity("«Ну, это жизнь, хуле, от неё не спрячешься.»")).toBe("«Ну, это жизнь, от неё не спрячешься.»")
  })
})
