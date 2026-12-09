import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import { anonymizeDiscussion, buildDemoSite, DEMO_DIR } from "../src/demo-site.js"
import { parseDiscussionHtml } from "../src/parse.js"

const page = (author: string, href: string) => `<html><body class="body_widget_discussion"><div class="js-header">2 comments</div>
<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message js-widget_message" data-post-id="5" data-peer="c123_5" data-peer-hash="abc">
<div class="tgme_widget_message_user"><a href="${href}"><i class="tgme_widget_message_user_photo bgcolor0"><img src="https://cdn4.telesco.pe/file/x.jpg"></i></a></div>
<div class="tgme_widget_message_bubble"><div class="tgme_widget_message_author accent_color"><a class="tgme_widget_message_author_name" href="${href}"><span dir="auto" class="name color0">${author}</span></a></div>
<div class="tgme_widget_message_text js-message_text" dir="auto">Очень интересная мысль, спасибо</div>
<a class="tgme_widget_message_date" href="https://t.me/Alexandr_Palchikov/172?comment=5"><time datetime="2024-05-01T10:00:00+00:00">May 1</time></a></div></div></div>
<script>var x=1</script><form class="js-new_message_form"></form></body></html>`

describe("the comments demo page", () => {
  it("a reader becomes a numbered reader: no name, profile link, photo, letter avatar or peer id", () => {
    const out = anonymizeDiscussion(page("Иван Петров", "https://t.me/ivan_p"), "Aleksandr Palchikov")
    expect(out).not.toMatch(/Иван|Петров|ivan_p|telesco\.pe|data-peer|<script/)
    const t = parseDiscussionHtml(out, { channel: "Alexandr_Palchikov", postId: 172, channelTitle: "Aleksandr Palchikov" })
    expect(t.comments.map((c) => [c.authorName, c.authorKind, c.photoUrl])).toEqual([["Читатель 1", "reader", undefined]])
  })

  it("the same reader keeps one number, the next one gets the next; letter avatars go; it is stable on a second pass", () => {
    const two = page("Иван Петров", "") + page("Анна Смирнова", "") + page("Иван Петров", "")
    const letter = two.replace('<i class="tgme_widget_message_user_photo bgcolor0">', '<i class="tgme_widget_message_user_photo bgcolor0" data-content="И"><img src="data:image/svg+xml;base64,AAAA">')
    const out = anonymizeDiscussion(letter, "Aleksandr Palchikov")
    expect(out.match(/Читатель \d/g)).toEqual(["Читатель 1", "Читатель 2", "Читатель 1"])
    expect(out).not.toMatch(/Иван|Анна|data-content|data:image/)
    expect(anonymizeDiscussion(out, "Aleksandr Palchikov")).toBe(out)
  })

  it("the channel's discussion group keeps its name and stays the author", () => {
    const out = anonymizeDiscussion(page("Сomments area | Aleksandr Palchikov", ""), "Aleksandr Palchikov")
    const t = parseDiscussionHtml(out, { channel: "Alexandr_Palchikov", postId: 172, channelTitle: "Aleksandr Palchikov" })
    expect(t.comments[0]?.authorKind).toBe("channel")
  })

  it("builds offline from the saved copy: the post, the list with replies, the widget, the JSON-LD", async () => {
    const html = readFileSync(await buildDemoSite(mkdtempSync(join(tmpdir(), "comments-demo-"))), "utf8")
    expect(html).toContain("<h1>Другая игра</h1>")
    expect(html).toContain("Читатель 1")
    expect(html).toContain('data-telegram-discussion="Alexandr_Palchikov/172"')
    expect(html).toContain('"commentCount"')
    const saved = readFileSync(join(DEMO_DIR, "Alexandr_Palchikov_172.html"), "utf8")
    expect(saved).not.toMatch(/telesco\.pe|data-peer|data-content|data:image/)
    // Every name in the saved copy is a numbered reader or the channel's own.
    const names = [...saved.matchAll(/class="name[^"]*">([^<]*)<|author_name"[^>]*>([^<]+)</g)].map((m) => (m[1] ?? m[2])!.trim())
    expect(names.length).toBeGreaterThan(0)
    for (const n of names) expect(n).toMatch(/^(Читатель \d+|.*Aleksandr Palchikov)$/)
  })
})
