/**
 * Prints the fake-door summary: npm run fakedoor:report [-- --days 30] [-- --json]
 * Reads FAKE_DOOR_URL (the Worker address, e.g. https://<host>) and FAKE_DOOR_REPORT_TOKEN (the
 * REPORT_TOKEN secret) from the environment. Never prints the token.
 */
import type { Report } from "../src/index.js"

export function formatReport(r: Report): string {
  const lines: string[] = []
  const key = (button: string, ext: string | null) => (ext ? `${button} / ${ext}` : button)
  lines.push(`Fake-door, last ${r.days} day(s), since ${r.since.slice(0, 10)}`)
  lines.push(
    `Presses ${r.totals.click}, popups ${r.totals.popup_open}, requests to join ${r.totals.join_click}, continued without ${r.totals.continue}, closed ${r.totals.popup_close}`,
  )
  lines.push("", "Presses by button / extension:")
  for (const c of r.clicks) lines.push(`  ${String(c.n).padStart(5)}  ${key(c.button, c.ext)}${c.gated ? "  (popup)" : ""}`)
  lines.push("", "Funnel by extension (popup -> request to join):")
  for (const f of r.funnel) lines.push(`  ${f.ext ?? "(no extension)"}: ${f.popups} -> ${f.joins} (${Math.round(f.conversion * 100)}%)`)
  lines.push("", "Requests to join by button:")
  for (const j of r.joins) lines.push(`  ${String(j.n).padStart(5)}  ${key(j.button, j.ext)}`)
  if (r.referrers.length) {
    lines.push("", "Referrers:")
    for (const x of r.referrers) lines.push(`  ${String(x.n).padStart(5)}  ${x.ref}`)
  }
  if (r.utm.length) {
    lines.push("", "utm:")
    for (const u of r.utm) lines.push(`  ${String(u.n).padStart(5)}  ${[u.utm_source, u.utm_medium, u.utm_campaign].filter(Boolean).join(" / ")}`)
  }
  lines.push("", `What people want to do (${r.notes.length}):`)
  for (const n of r.notes) lines.push(`  ${n.ts.slice(0, 16).replace("T", " ")}  ${key(n.button, n.ext)} [${n.type}]: ${n.note.replace(/\s+/g, " ")}`)
  return lines.join("\n")
}

async function main(argv: string[]): Promise<number> {
  const base = (process.env.FAKE_DOOR_URL ?? "").replace(/\/+$/, "")
  const token = process.env.FAKE_DOOR_REPORT_TOKEN ?? ""
  if (!base || !token) {
    console.error("Set FAKE_DOOR_URL and FAKE_DOOR_REPORT_TOKEN (workers/fake-door/README.md).")
    return 2
  }
  const i = argv.indexOf("--days")
  const days = i >= 0 ? Number(argv[i + 1]) || 30 : 30
  const response = await fetch(`${base}/report?days=${days}`, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) {
    console.error(`Report failed: HTTP ${response.status}`)
    return 1
  }
  const report = (await response.json()) as Report
  console.log(argv.includes("--json") ? JSON.stringify(report, null, 2) : formatReport(report))
  return 0
}

if (process.argv[1]?.endsWith("report.ts")) process.exitCode = await main(process.argv.slice(2))
