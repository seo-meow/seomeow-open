/**
 * Acceptance on a whole channel archive: @ZuliaLoikova, 7590 posts from 2019 to 2026 (demo/zulialoikova.json.gz,
 * the latest 100 as full t.me/s posts, the rest as text), against a manual review of every candidate post
 * (test/fixtures/zulialoikova-truth.json: 1212 vacancies in 1051 posts).
 *
 *   recall:    the share of the review's posts that give at least one vacancy on the site;
 *   precision: the share of the site's vacancies whose post is in the review.
 *
 * Both must stay at 95% or above. The rules are general (no post ids): a change that lowers either fails here.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { beforeAll, describe, expect, it } from "vitest"

import { exclusion } from "../src/detect.js"
import { jobsFromPost } from "../src/jobs.js"
import { noModel } from "../src/model.js"
import { readSnapshot, snapshotPosts } from "../src/snapshot.js"

const truth = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "zulialoikova-truth.json"), "utf8")) as { vacancies: number; posts: { post: number; date: string; vacancies: number }[] }

describe("@ZuliaLoikova, the whole archive against a manual review", () => {
  const site = new Map<number, number>()
  let read = 0
  beforeAll(async () => {
    const saved = readSnapshot("ZuliaLoikova")!
    const s = saved.snapshot
    const posts = snapshotPosts(s)
    read = posts.length
    const ctx = { blog: "https://zulialoikova.seomeow.com", channelName: s.channel.name, channelUsername: s.channel.username, channelAbout: s.channel.description, provider: noModel(), validDays: 30, now: new Date(s.read_at) }
    for (const p of posts) {
      if (exclusion(p)) continue
      const r = await jobsFromPost(p, ctx)
      if (r.vacancy) site.set(Number(p.slug), r.jobs.length)
    }
  }, 120_000)

  it("the saved copy covers the archive: every post of the review is in it", () => {
    expect(read).toBeGreaterThan(1500)
    const ids = new Set(snapshotPosts(readSnapshot("ZuliaLoikova")!.snapshot).map((p) => Number(p.slug)))
    expect(truth.posts.filter((t) => !ids.has(t.post))).toEqual([])
  })

  it("recall and precision are 95% or above", () => {
    const inTruth = new Set(truth.posts.map((t) => t.post))
    const found = truth.posts.filter((t) => site.has(t.post)).length
    const jobs = [...site.values()].reduce((a, b) => a + b, 0)
    const right = [...site.entries()].filter(([id]) => inTruth.has(id)).reduce((a, [, n]) => a + n, 0)
    const recall = found / truth.posts.length
    const precision = right / jobs
    console.log(`ZuliaLoikova: ${site.size} posts, ${jobs} vacancies on the site; recall ${(recall * 100).toFixed(1)}% (${found}/${truth.posts.length}), precision ${(precision * 100).toFixed(1)}% (${right}/${jobs})`)
    expect(recall).toBeGreaterThanOrEqual(0.95)
    expect(precision).toBeGreaterThanOrEqual(0.95)
  })

  it("the latest 100 posts, where the old demo read: every vacancy of the review found, nothing extra", () => {
    const latest = truth.posts.filter((t) => t.post >= 7949)
    expect(latest.every((t) => site.has(t.post))).toBe(true)
    expect([...site.keys()].filter((id) => id >= 7949 && !truth.posts.some((t) => t.post === id))).toEqual([])
  })
})
