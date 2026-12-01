/**
 * Command line of the site-sync extension. Run from extensions/site-sync:
 *
 *   npm run status                              on/off, settings, secret fingerprint, delivered posts, domain check
 *   npm run enable | npm run disable            on / off (settings, secret and delivered posts are kept)
 *   npm run cli -- set webhook_url https://example.com/api/seomeow     any manifest setting (settings.ts)
 *   npm run cli -- secret [--show] [--rotate]   the signing secret for the receiver (fingerprint unless --show)
 *   npm run sync -- [--limit 10] [--full]       one poll: new and edited posts -> signed webhook
 *   npm run watch -- [--interval 300]           poll forever
 *   npm run cli -- deliveries [--tail 20]       the delivery log
 *   npm run cli -- verify token                 what to put into DNS TXT or the meta tag
 *   npm run cli -- verify check [--method meta_tag]
 *   npm run cli -- plan                         canonical / redirect plan per delivered post (not applied by the blog yet)
 *   npm run receiver -- [--port 8790] [--dir site]   the bundled Node receiver with this installation's secret
 *   npm run demo -- [--posts 5] [--out out]     the whole flow end to end against a local receiver
 *
 * Offline: `--source fixture` answers the blog's public API from test/fixtures (demo-site.seomeow.com).
 * Environment: .env.example. No third-party key is needed.
 */
import { createHash, randomBytes } from "node:crypto"
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { join, resolve } from "node:path"

import { signWebhookPayload } from "@seomeow/sdk"

import { startReceiver } from "../receivers/node/receiver.mjs"
import { guardedFetch, resilientFetch } from "./blogfetch.js"
import { deliver, USER_AGENT } from "./deliver.js"
import { FIXTURE_BLOG, FIXTURES_DIR, fixtureBlogFetch } from "./fixtures.js"
import { indexingPlan } from "./indexing.js"
import { fileLog, memoryLog } from "./log.js"
import { BlogError, ConfigError, ExtensionOffError, SiteSync, type SyncReport } from "./sync.js"
import { fileStore, Installation, memoryStore } from "./state.js"
import { instructions, META_NAME, tokenFor, verifyInstallation } from "./verify.js"
import type { PostChangedEvent, VerificationMethod } from "./types.js"

const DEFAULT_BLOG = "https://alexandr-palchikov.seomeow.com"

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
function bool(args: string[], name: string): boolean {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return false
  args.splice(i, 1)
  return true
}

export const MIN_INTERVAL_SEC = 30

/** The `watch` poll interval in seconds: at least 30 s, and it says so when it raises the value. */
export function watchInterval(asked: string, out: (s: string) => void = () => {}): number {
  const n = Number(asked)
  if (!Number.isFinite(n) || n <= 0) {
    out(`site-sync: warning: --interval ${JSON.stringify(asked)} is not a number of seconds; using 300 s`)
    return 300
  }
  if (n < MIN_INTERVAL_SEC) {
    out(`site-sync: warning: --interval ${n} is below the minimum of ${MIN_INTERVAL_SEC} s (the blog's API is polled, not pushed); using ${MIN_INTERVAL_SEC} s`)
    return MIN_INTERVAL_SEC
  }
  return Math.round(n)
}

export const fingerprint = (secret: string | undefined) => (secret ? `sha256:${createHash("sha256").update(secret).digest("hex").slice(0, 12)}` : "not set")

function summary(r: SyncReport): string {
  if (r.skipped) return `site-sync: ${r.skipped}`
  return `site-sync: checked ${r.checked} posts of ${r.blog} -> ${r.target}: created ${r.created.length}, edited ${r.edited.length}, unpublished ${r.unpublished.length}, unchanged ${r.unchanged}, failed ${r.failed.length}${r.failed.map((f) => `\n  failed ${f.slug}: ${f.error}`).join("")}`
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env, out: (s: string) => void = console.log): Promise<number> {
  const args = [...argv]
  const offline = (flag(args, "source") ?? env.SEOMEOW_SITE_SYNC_SOURCE) === "fixture"
  const blogFlag = flag(args, "blog")
  const blog = offline ? FIXTURE_BLOG : (blogFlag ?? env.SEOMEOW_SITE_SYNC_BLOG ?? DEFAULT_BLOG)
  const allowLocal = env.SEOMEOW_SITE_SYNC_ALLOW_LOCAL === "1"
  const installation = new Installation(fileStore(resolve(env.SEOMEOW_SITE_SYNC_STATE ?? ".data/state.json")), { envSecret: env.SEOMEOW_SITE_SYNC_SECRET, allowLocal })
  const log = fileLog(resolve(env.SEOMEOW_SITE_SYNC_LOG ?? ".data/deliveries.jsonl"))
  const fetchImpl = offline ? fixtureBlogFetch(env.SEOMEOW_SITE_SYNC_FIXTURES ?? FIXTURES_DIR, (Number(flag(args, "fixture-version") ?? 1) === 2 ? 2 : 1)) : guardedFetch(resilientFetch(), { allowLocal })
  const [command = "status", ...rest] = args
  const service = () => new SiteSync({ blog, installation, log, ...(fetchImpl ? { fetch: fetchImpl } : {}) })

  try {
    if (offline && blogFlag) throw new Error(`--source fixture runs offline on ${FIXTURE_BLOG}; drop --blog ${blogFlag}`)
    switch (command) {
      case "status": {
        const s = installation.state()
        out(
          JSON.stringify(
            { enabled: s.enabled, settings: installation.settings(), ignored_settings: installation.ignoredSettings(), secret: fingerprint(installation.secret()), delivered: Object.keys(s.cursor).length, verification: s.verification ?? null, blog, offline, allowLocal },
            null,
            2,
          ),
        )
        return 0
      }
      case "enable":
        installation.enable()
        out(`site-sync: on (settings and delivered posts kept from before; secret ${fingerprint(installation.secret())})`)
        return 0
      case "disable":
        installation.disable()
        out("site-sync: off. Nothing is fetched or sent; settings, secret and delivered posts are kept.")
        return 0
      case "reset":
        installation.reset()
        out("site-sync: data deleted, off, defaults restored, secret removed")
        return 0
      case "set": {
        const [key, value] = rest
        if (!key || value === undefined) throw new Error("usage: set <key> <value>")
        installation.set(key, value)
        out(`site-sync: ${key} = ${JSON.stringify((installation.settings() as unknown as Record<string, unknown>)[key])}`)
        return 0
      }
      case "unset": {
        if (!rest[0]) throw new Error("usage: unset <key>")
        installation.unset(rest[0])
        out(`site-sync: ${rest[0]} back to default`)
        return 0
      }
      case "secret": {
        if (bool(rest, "rotate")) installation.rotateSecret()
        const secret = installation.secret()
        if (!secret) throw new ConfigError("no secret yet: run `npm run enable` once")
        out(bool(rest, "show") ? secret : `secret ${fingerprint(secret)} (add --show to print it for the receiver's SEOMEOW_SITE_SYNC_SECRET)`)
        return 0
      }
      case "sync": {
        const r = await service().sync({ limit: Number(flag(rest, "limit") ?? 10), full: bool(rest, "full") })
        out(summary(r))
        return r.failed.length ? 4 : 0
      }
      case "watch": {
        const asked = flag(rest, "interval") ?? env.SEOMEOW_SITE_SYNC_INTERVAL ?? "300"
        const interval = watchInterval(asked, out)
        const limit = Number(flag(rest, "limit") ?? 10)
        const s = service()
        const ignored = installation.ignoredSettings()
        for (const [key, why] of Object.entries(ignored)) out(`site-sync: warning: ${key} ${why}`)
        out(`site-sync: polling ${s.blogUrl} every ${interval} s`)
        for (;;) {
          try {
            out(`${new Date().toISOString()} ${summary(await s.sync({ limit }))}`)
          } catch (e) {
            if (e instanceof ExtensionOffError) out(`${new Date().toISOString()} site-sync is off, waiting`)
            else out(`${new Date().toISOString()} site-sync: ${(e as Error).message}`)
          }
          await new Promise((r) => setTimeout(r, interval * 1000))
        }
      }
      case "deliveries": {
        for (const e of log.tail(Number(flag(rest, "tail") ?? 20))) {
          out(`${e.at} ${e.outcome.padEnd(9)} #${e.attempt} ${e.status ?? "-"} ${e.action} ${e.slug} ${e.siteUrl ?? e.error ?? ""}`)
        }
        return 0
      }
      case "verify": {
        const sub = rest[0] ?? "token"
        if (sub === "token") {
          const { token, host } = tokenFor(installation)
          if (!host) throw new ConfigError("site_url is not set: npm run cli -- set site_url https://example.com")
          const how = instructions(host, token)
          out(`DNS TXT:  ${how.dns_txt}\nMeta tag: ${how.meta_tag}\nThen: npm run cli -- verify check --method dns_txt|meta_tag`)
          return 0
        }
        if (sub === "check") {
          const method = flag(rest, "method") as VerificationMethod | undefined
          const r = await verifyInstallation(installation, method)
          out(JSON.stringify(r, null, 2))
          return r.ok ? 0 : 5
        }
        throw new Error("usage: verify token | verify check [--method dns_txt|meta_tag]")
      }
      case "plan": {
        out(JSON.stringify(await indexingPlan(installation, service().blogUrl), null, 2))
        return 0
      }
      case "receiver": {
        const port = Number(flag(rest, "port") ?? 8790)
        const dir = resolve(flag(rest, "dir") ?? "out/receiver-site")
        const server = await startReceiver({ port, dir, publicUrl: flag(rest, "public-url") ?? `http://127.0.0.1:${port}`, secret: installation.secret(), log: out })
        out(`receiver on http://127.0.0.1:${(server.address() as AddressInfo).port}/seomeow , pages at /blog/ , files in ${dir}`)
        return await new Promise<number>(() => {})
      }
      case "demo": {
        if (!installation.isEnabled()) throw new ExtensionOffError()
        const outDir = resolve(flag(rest, "out") ?? "out")
        const posts = Number(flag(rest, "posts") ?? 5)
        return await demo({ blog, offline, outDir, posts, out, fetch: fetchImpl })
      }
      default:
        out(`unknown command: ${command}`)
        return 2
    }
  } catch (e) {
    if (e instanceof ExtensionOffError) {
      out(`site-sync: ${e.message}`)
      return 3
    }
    if (e instanceof ConfigError || e instanceof BlogError) {
      out(`site-sync: ${e.message}`)
      return 1
    }
    out(`site-sync: ${(e as Error).message}`)
    return 1
  }
}

/**
 * The whole flow against a local receiver, with its own throwaway state (the real installation's
 * settings are not touched; the real installation must be on). Steps are written to
 * <out>/demo-report.json; the receiver's pages to <out>/site; the delivery log to <out>/deliveries.jsonl.
 */
async function demo(o: { blog: string; offline: boolean; outDir: string; posts: number; out: (s: string) => void; fetch: typeof fetch }): Promise<number> {
  const { outDir, out } = o
  rmSync(join(outDir, "site"), { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const secret = `whsec_demo_${randomBytes(12).toString("hex")}`
  const receiverLog: string[] = []
  const server = await startReceiver({ port: 0, dir: join(outDir, "site"), publicUrl: "http://127.0.0.1:0", secret, failFirst: 1, log: (m) => receiverLog.push(m) })
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`
  server.close()
  // Restart on the same port with the right public URL in the page addresses.
  const receiver = await startReceiver({ port, dir: join(outDir, "site"), publicUrl: base, secret, failFirst: 1, log: (m) => receiverLog.push(m) })
  const steps: { step: string; result: unknown }[] = []
  const log = memoryLog()
  const inst = new Installation(memoryStore(), { envSecret: secret, allowLocal: true })
  inst.enable()
  inst.set("site_url", base)
  inst.set("webhook_url", `${base}/seomeow`)
  inst.set("post_url_pattern", `${base}/blog/{slug}/`)
  const fetchV1 = o.offline ? fixtureBlogFetch(FIXTURES_DIR, 1) : o.fetch
  let sample: PostChangedEvent | undefined
  const onEvent = (e: PostChangedEvent) => void (sample ??= e)
  const make = (f: typeof fetch = o.fetch) => new SiteSync({ blog: o.blog, installation: inst, log, backoffMs: [0, 500, 1000], fetch: f, onEvent })
  const step = (name: string, result: unknown) => {
    steps.push({ step: name, result })
    out(`${name}: ${typeof result === "string" ? result : JSON.stringify(result)}`)
  }
  try {
    const r1 = await make(fetchV1).sync({ limit: o.posts })
    step("1. first poll (the receiver answers 503 once, so the first post is retried)", summary(r1))
    const r2 = await make(fetchV1).sync({ limit: o.posts })
    step("2. second poll, nothing changed", summary(r2))
    if (o.offline) {
      const r3 = await make(fixtureBlogFetch(FIXTURES_DIR, 2)).sync({ limit: o.posts, full: true })
      step("3. the blog a day later (--full): post 11 edited, 12 touched only, 10 removed, 13 new", summary(r3))
    } else {
      const newest = Object.keys(inst.cursor()).sort().at(-1)
      const r3 = await make().sync({ limit: o.posts, transform: (p) => (p.slug === newest ? { ...p, title: `${p.title} (edited in this demo run)` } : p) })
      step(`3. simulated edit of ${newest} (title changed in this run only; the real blog is not touched)`, summary(r3))
    }
    // A lost response: SeoMeow resends the same event id, the site must not save it twice.
    const [slug, entry] = Object.entries(inst.cursor())[0]!
    const resend: PostChangedEvent = { id: entry.eventId, type: "post.changed", schema_version: 1, created_at: entry.lastModifiedAt, channel_id: entry.channelId ?? "", data: { action: "edited", publish_mode: "publish", blog_url: make().blogUrl, slug, post_id: entry.postId } }
    const dup = await deliver(resend, { target: `${base}/seomeow`, secret, allowLocal: true, backoffMs: [0] })
    step("4. the same event id sent again", { duplicate: dup.duplicate, status: dup.status })
    const forged = await deliver(resend, { target: `${base}/seomeow`, secret: "whsec_wrong", allowLocal: true, backoffMs: [0] })
    step("5. signed with a wrong secret", { ok: forged.ok, status: forged.status, error: forged.error })
    inst.disable()
    let offMsg = ""
    try {
      await make(fetchV1).sync({ limit: o.posts })
    } catch (e) {
      offMsg = (e as Error).message
    }
    step("6. turned off: poll refused, nothing fetched", offMsg)
    inst.enable()
    const r7 = await make(o.offline ? fixtureBlogFetch(FIXTURES_DIR, 2) : o.fetch).sync({ limit: o.posts })
    step("7. turned on again: settings and delivered posts kept", { webhook_url: inst.settings().webhook_url, delivered: Object.keys(inst.cursor()).length, poll: summary(r7) })
    // Domain check on the local site: the home page carries the meta tag, then the indexing plan.
    const { token } = tokenFor(inst)
    writeFileSync(join(outDir, "site", "index.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="${META_NAME}" content="${token}"><title>Demo site</title></head><body><a href="/blog/">Blog</a></body></html>\n`)
    inst.set("seomeow_indexing", "canonical_to_site")
    const before = await indexingPlan(inst, make().blogUrl)
    step("8. canonical_to_site before the domain check", before.posts.map((p) => `${p.slug}: ${p.effective} (${p.reason})`))
    const v = await verifyInstallation(inst, "meta_tag")
    step("9. domain check by meta tag on the local site", { ok: v.ok, host: v.host, method: v.method })
    const after = await indexingPlan(inst, make().blogUrl)
    step("10. canonical_to_site after the domain check", after.posts.map((p) => `${p.slug}: ${p.effective} (${p.reason})`))
    writeFileSync(join(outDir, "indexing-plan.json"), `${JSON.stringify(after, null, 2)}\n`)
  } finally {
    receiver.close()
  }
  if (sample) {
    const body = JSON.stringify(sample)
    const headers = { "content-type": "application/json; charset=utf-8", "user-agent": USER_AGENT, "x-seomeow-signature": await signWebhookPayload(body, secret), "x-seomeow-event": sample.type, "x-seomeow-event-id": sample.id, "idempotency-key": sample.id, "x-seomeow-delivery-attempt": "1" }
    writeFileSync(join(outDir, "payload-sample.json"), `${JSON.stringify({ note: "one webhook as sent by the demo (signed with a throwaway demo secret)", method: "POST", url: `${base}/seomeow`, headers, body: sample }, null, 2)}\n`)
  }
  writeFileSync(join(outDir, "deliveries.jsonl"), log.entries.map((e) => JSON.stringify(e)).join("\n") + "\n")
  writeFileSync(join(outDir, "receiver.log"), receiverLog.join("\n") + "\n")
  writeFileSync(join(outDir, "demo-report.json"), `${JSON.stringify({ blog: o.blog, offline: o.offline, receiver: base, at: new Date().toISOString(), steps }, null, 2)}\n`)
  try {
    cpSync(join(outDir, "site", "posts"), join(outDir, "payloads"), { recursive: true })
  } catch {
    // no posts delivered
  }
  out(`written: ${join(outDir, "demo-report.json")}, payload-sample.json, deliveries.jsonl, receiver.log, indexing-plan.json, site/blog/index.html`)
  return 0
}

const isEntry = process.argv[1] && resolve(process.argv[1]).endsWith(join("extensions", "site-sync", "src", "cli.ts"))
if (isEntry) {
  void main(process.argv.slice(2)).then((code) => {
    if (code !== 0) process.exitCode = code
  })
}
