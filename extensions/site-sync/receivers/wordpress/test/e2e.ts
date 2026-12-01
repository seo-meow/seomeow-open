/**
 * Drives the real site-sync service against a WordPress with the plugin (started by run.sh).
 * The blog is the offline demo blog (test/fixtures), so only localhost is contacted.
 */
import assert from "node:assert/strict"

import { deliver } from "../../../src/deliver.js"
import { fixtureBlogFetch } from "../../../src/fixtures.js"
import { memoryLog } from "../../../src/log.js"
import { Installation, memoryStore } from "../../../src/state.js"
import { SiteSync } from "../../../src/sync.js"
import type { PostChangedEvent } from "../../../src/types.js"

const WP = process.env.SEOMEOW_WP_URL ?? "http://127.0.0.1:8088"
const secret = process.env.SEOMEOW_SITE_SYNC_SECRET!
const hook = `${WP}/?rest_route=/seomeow/v1/webhook`
const say = (s: string) => console.log(s)

const log = memoryLog()
let last: PostChangedEvent | undefined
const inst = new Installation(memoryStore(), { envSecret: secret, allowLocal: true })
inst.enable()
inst.set("delivery", "wordpress")
inst.set("site_url", WP)
inst.set("webhook_url", hook)
const run = (version: 1 | 2, full = false, i: Installation = inst) =>
  new SiteSync({ blog: "https://demo-site.seomeow.com", installation: i, log, fetch: fixtureBlogFetch(undefined, version), backoffMs: [0, 500], onEvent: (e) => void (last = e) }).sync({ limit: 10, full })

const r1 = await run(1)
say(`1. first poll -> WordPress: created ${r1.created.join(", ")}; failed ${r1.failed.length}`)
assert.equal(r1.created.length, 3)
assert.equal(r1.failed.length, 0)
for (const [slug, e] of Object.entries(inst.cursor())) {
  assert.ok(e.siteUrl?.startsWith(WP), `${slug}: permalink ${e.siteUrl}`)
  const page = await fetch(e.siteUrl!)
  const html = await page.text()
  assert.equal(page.status, 200, `${e.siteUrl} answered ${page.status}`)
  say(`   ${slug} -> ${e.siteUrl} (HTTP ${page.status}, ${html.includes("</article>") ? "post page" : "page"})`)
}
const first = await (await fetch(inst.cursor()["10-first-post"]!.siteUrl!)).text()
assert.ok(first.includes("Hello from the channel."), "post 10 text on the WordPress page")
assert.ok(!first.includes("<script>alert(1)</script>"), "script text stays escaped")

const r2 = await run(1)
say(`2. second poll: unchanged ${r2.unchanged}, sent ${r2.created.length + r2.edited.length}`)
assert.equal(r2.unchanged, 3)

const r3 = await run(2, true)
say(`3. a day later (--full): edited ${r3.edited.join(", ")}; created ${r3.created.join(", ")}; unpublished ${r3.unpublished.join(", ")}; unchanged ${r3.unchanged}`)
assert.deepEqual(r3.edited, ["11-second-post"])
assert.deepEqual(r3.created, ["13-fourth-post"])
assert.deepEqual(r3.unpublished, ["10-first-post"])
const edited = await (await fetch(inst.cursor()["11-second-post"]!.siteUrl!)).text()
assert.ok(edited.includes("Version two of the second post."), "the edit reached the WordPress post")
const gone = await fetch(`${WP}/10-first-post/`)
say(`   the removed post's page now answers ${gone.status}`)
assert.equal(gone.status, 404)

const dup = await deliver(last!, { target: hook, secret, allowLocal: true, backoffMs: [0] })
say(`4. the same event again -> duplicate: ${dup.duplicate} (HTTP ${dup.status})`)
assert.equal(dup.duplicate, true)

const forged = await deliver(last!, { target: hook, secret: "whsec_wrong", allowLocal: true, backoffMs: [0] })
say(`5. a wrong secret -> HTTP ${forged.status}, ok ${forged.ok}`)
assert.equal(forged.status, 401)

const drafts = new Installation(memoryStore(), { envSecret: secret, allowLocal: true })
drafts.enable()
drafts.set("delivery", "wordpress")
drafts.set("webhook_url", hook)
drafts.set("publish_mode", "draft")
const r6 = await new SiteSync({ blog: "https://demo-site.seomeow.com", installation: drafts, log, fetch: fixtureBlogFetch(undefined, 2) }).sync({ limit: 1 })
assert.deepEqual(r6.created, ["13-fourth-post"])
say(`6. publish_mode draft: ${r6.created.join(", ")} sent; page address returned: ${drafts.cursor()["13-fourth-post"]?.siteUrl ?? "none (draft)"}`)
assert.equal(drafts.cursor()["13-fourth-post"]?.siteUrl, undefined)
const draftPage = await fetch(`${WP}/13-fourth-post/`)
say(`   the post's public page now answers ${draftPage.status} (a draft is not public)`)
assert.equal(draftPage.status, 404)

const wpJson = await fetch(`${WP}/wp-json/seomeow/v1/webhook`, { method: "POST", body: "{}" })
say(`7. /wp-json/seomeow/v1/webhook without a signature -> HTTP ${wpJson.status}`)
assert.equal(wpJson.status, 401)

for (const slug of [".", "..", "../x"]) {
  const bad = { ...last!, id: `evt_unsafe_${slug.length}`, data: { ...last!.data, action: "unpublished" as const, slug } }
  delete (bad.data as { post?: unknown }).post
  const r = await deliver(bad, { target: hook, secret, allowLocal: true, backoffMs: [0] })
  say(`8. a signed unpublished with slug ${JSON.stringify(slug)} -> HTTP ${r.status}`)
  assert.equal(r.status, 400)
}

say(`deliveries logged: ${log.entries.length}; outcomes: ${[...new Set(log.entries.map((e) => e.outcome))].join(", ")}`)
say("WordPress e2e: all checks passed")
