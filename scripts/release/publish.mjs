#!/usr/bin/env node
// Publishes the four npm packages of a release. Run after `version.mjs set` and `npm run build`.
//
// Authentication: npm trusted publishing (OIDC). The job needs `permissions: id-token: write`, a
// GitHub-hosted runner, npm >= 11.5.1 and Node >= 22.14; each package needs a Trusted Publisher on
// npmjs.com (RELEASE.md). npm tries OIDC first and falls back to a token only if OIDC fails.
//
// Environment:
//   ACTIONS_ID_TOKEN_REQUEST_URL / _TOKEN   set by GitHub when the job may request an OIDC token.
//   NODE_AUTH_TOKEN   optional fallback token (secrets.NPM_TOKEN). Not needed with trusted publishing;
//                     when set, the summary warns that bypass-2FA tokens stop publishing in January 2027.
//   RELEASE_DRY_RUN   "true" forces a dry run (pull requests, untagged runs).
//   REPO_PRIVATE      "true" when the GitHub repository is private: npm provenance works only for public
//                     repositories, so a private repository publishes without provenance (with a warning).
//
// No OIDC and no token = dry run with a loud warning, never a silent no-op.
// A version that is already on npm is skipped, so re-running a release after a partial failure is safe.
// Pre-release versions (1.2.3-rc.1) go to the dist-tag "next", not "latest".

import { spawnSync } from "node:child_process"
import { appendFileSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { PACKAGES, REPO_DIR } from "./version.mjs"

/** Minimums for npm trusted publishing (docs.npmjs.com/trusted-publishers). */
export const MIN_NPM = "11.5.1"
export const MIN_NODE = "22.14.0"

/** What the Trusted Publisher of every package must say on npmjs.com. */
export const TRUSTED_PUBLISHER = {
  organization: "seo-meow",
  repository: "seomeow-open",
  workflow: "release.yml",
  environment: "", // left empty: no GitHub environment on the Free plan with a private repository
}

function npm(args) {
  const result = spawnSync("npm", args, { cwd: REPO_DIR, encoding: "utf8" })
  if (result.error) throw result.error
  return result
}

/** true / false, or throws when npm cannot tell (network, auth). */
export function isPublished(name, version, run = npm) {
  const result = run(["view", `${name}@${version}`, "version", "--json"])
  if (result.status === 0) return result.stdout.trim() !== ""
  if (/E404|404 Not Found/.test(`${result.stderr}${result.stdout}`)) return false
  throw new Error(`npm view ${name}@${version} failed:\n${result.stderr || result.stdout}`)
}

/** "11.5.1" >= "11.5.0"; ignores a leading "v" and any pre-release suffix. */
export function atLeast(version, minimum) {
  const parse = (v) => String(v).trim().replace(/^v/, "").split("-")[0].split(".").map((n) => Number.parseInt(n, 10) || 0)
  const a = parse(version)
  const b = parse(minimum)
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}

/**
 * How this run publishes: { dryRun, oidc, token, provenance, warnings[], errors[] }.
 * `versions` = { npm, node } of the running tools (checked only for a real OIDC publish).
 */
export function plan(env, versions) {
  const oidc = Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)
  const token = Boolean(env.NODE_AUTH_TOKEN && env.NODE_AUTH_TOKEN.trim())
  const forced = env.RELEASE_DRY_RUN === "true"
  const dryRun = forced || (!oidc && !token)
  const isPrivate = env.REPO_PRIVATE === "true"
  const warnings = []
  const notes = []
  const errors = []

  if (forced) {
    notes.push("Dry run (pull request or untagged run): nothing is published.")
  } else if (!oidc && !token) {
    warnings.push(
      "No OIDC token (the job needs `permissions: id-token: write` on a GitHub-hosted runner) and no NPM_TOKEN: DRY RUN, nothing is published to npm. See RELEASE.md.",
    )
  }

  if (!dryRun) {
    if (oidc) {
      notes.push(
        `Trusted publishing (OIDC): ${TRUSTED_PUBLISHER.organization}/${TRUSTED_PUBLISHER.repository}, workflow ${TRUSTED_PUBLISHER.workflow}, no environment.`,
      )
      if (!atLeast(versions.npm, MIN_NPM)) errors.push(`npm ${versions.npm} is too old for trusted publishing: need ${MIN_NPM} or later.`)
      if (!atLeast(versions.node, MIN_NODE)) errors.push(`Node ${versions.node} is too old for trusted publishing: need ${MIN_NODE} or later.`)
    }
    if (token) {
      warnings.push(
        "NPM_TOKEN is set. It is only a fallback: npm uses OIDC first and the token only if OIDC fails. npm stops direct publishing with bypass-2FA tokens around January 2027 (stage only). Delete the secret once trusted publishing has released a version (RELEASE.md).",
      )
    }
    if (isPrivate) {
      warnings.push(
        "The repository is private: npm gives no provenance for private repositories, so these versions are published WITHOUT provenance. Make seo-meow/seomeow-open public to get provenance on the next release.",
      )
    }
  }

  return { dryRun, oidc, token, provenance: !dryRun && !isPrivate, warnings, notes, errors }
}

export function publishArgs(dir, { version, dryRun, provenance = !dryRun }) {
  // "./" keeps npm from reading "packages/sdk" as a GitHub shorthand.
  const args = ["publish", `./${dir}`, "--access", "public"]
  if (version.includes("-")) args.push("--tag", "next")
  if (dryRun) args.push("--dry-run")
  // Public repository: provenance (automatic with OIDC, explicit for the token fallback).
  // Private repository: npm refuses --provenance (E422), so it is turned off explicitly.
  else args.push(provenance ? "--provenance" : "--provenance=false")
  return args
}

/** One line that tells the owner where to look when a real publish fails. */
export function failureHint(name) {
  const tp = TRUSTED_PUBLISHER
  return `Check the Trusted Publisher of ${name} on https://www.npmjs.com/package/${name}/access: organization ${tp.organization}, repository ${tp.repository}, workflow ${tp.workflow}, environment name empty, "npm publish" allowed. A new configuration expires if it has no successful publish within 2 days.`
}

function summary(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`)
}

function toolVersions() {
  const result = spawnSync("npm", ["--version"], { encoding: "utf8" })
  return { npm: (result.stdout || "0.0.0").trim(), node: process.versions.node }
}

export function main(env = process.env) {
  const p = plan(env, toolVersions())
  const head = []
  for (const msg of p.warnings) {
    console.log(`::warning title=npm publish::${msg}`)
    head.push(`> **${msg}**`, "")
  }
  for (const msg of p.notes) {
    console.log(msg)
    head.push(msg, "")
  }
  if (p.errors.length) {
    for (const msg of p.errors) console.log(`::error title=npm publish stopped::${msg}`)
    summary(["## npm", "", ...head, ...p.errors.map((m) => `> **${m}** Nothing was published.`)])
    return 1
  }

  const rows = ["| Package | Version | Result |", "|---|---|---|"]
  let failed = 0
  for (const dir of PACKAGES) {
    const { name, version } = JSON.parse(readFileSync(join(REPO_DIR, dir, "package.json"), "utf8"))
    let result
    try {
      if (isPublished(name, version)) {
        result = "already on npm, skipped"
      } else {
        const args = publishArgs(dir, { version, dryRun: p.dryRun, provenance: p.provenance })
        console.log(`::group::npm ${args.join(" ")}`)
        const run = spawnSync("npm", args, { cwd: REPO_DIR, stdio: "inherit", env })
        console.log("::endgroup::")
        if (run.status !== 0) throw new Error(`npm publish exited with ${run.status}${p.dryRun ? "" : `. ${failureHint(name)}`}`)
        result = p.dryRun ? "dry run ok, not published" : p.provenance ? "published with provenance" : "published, no provenance"
      }
    } catch (error) {
      failed++
      result = `FAILED: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`
      console.log(`::error title=${name}@${version}::${error instanceof Error ? error.message : String(error)}`)
    }
    console.log(`${name}@${version}: ${result}`)
    rows.push(`| \`${name}\` | ${version} | ${result} |`)
  }
  summary(["## npm", "", ...head, ...rows])
  return failed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
