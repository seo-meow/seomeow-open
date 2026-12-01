/**
 * Build check for Cloudflare and Vercel: loads every block, renders each one for each of its
 * slots from the offline fixtures, and checks the block document headers. Writes public/robots.txt
 * (Vercel serves public/ as static files; every other path goes to api/handler.js).
 * Exits non-zero on the first problem, so a broken block never reaches a deploy.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { demoFixtures } from "../fixtures/demo.js"
import { createApp } from "../src/app.js"
import { BLOCKS } from "../src/blocks/index.js"
import { isSafeSandbox } from "../src/lib/frame-contract.js"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const app = createApp({ fixtures: demoFixtures(), env: { SEOMEOW_CHANNEL: "demo" } })
let failures = 0

for (const block of BLOCKS) {
  for (const slot of block.slots) {
    const res = await app.handle(new Request(`https://build.local/block/${block.id}?channel=demo&post=6-kak-kanal-nakhodyat-ii-assistenty&slot=${slot}`))
    const csp = res.headers.get("content-security-policy") ?? ""
    const sandbox = csp.match(/sandbox ([^;]+)/)?.[1] ?? ""
    const ok = res.status === 200 && csp.includes("frame-ancestors https://*.seomeow.com") && isSafeSandbox(sandbox) && !/unsafe-inline|unsafe-eval/.test(csp)
    console.log(`${ok ? "ok  " : "FAIL"} /block/${block.id} slot=${slot} -> ${res.status}`)
    if (!ok) failures++
  }
}

mkdirSync(join(ROOT, "public"), { recursive: true })
writeFileSync(join(ROOT, "public", "robots.txt"), "User-agent: *\nDisallow: /\n")
if (failures) {
  console.error(`${failures} block check(s) failed`)
  process.exit(1)
}
console.log(`ok   ${BLOCKS.length} blocks, public/robots.txt written`)
