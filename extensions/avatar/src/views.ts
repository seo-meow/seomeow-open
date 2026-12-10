/**
 * Post views for the "what resonates" report. The SeoMeow public API has no views, so this reads
 * Telegram's own public preview of the channel (https://t.me/s/<channel>), where every message
 * shows its view counter. Real data, no key, only for public channels; it is Telegram's markup,
 * not an API, so it can change. Optional and off unless asked for (`report --views telegram`).
 * Only the host t.me is ever requested, and the channel name is checked first.
 *
 * Views in Telegram grow with a post's age, so the report compares posts within the same months
 * as well as overall. Production path: views from the blog (Yandex Metrica) or crawl-bot - a team
 * task in docs/extensions/avatar.md.
 */
export interface ViewsResult {
  source: string
  views: Map<number, number>
  pages: number
  complete: boolean
}

const CHANNEL_RE = /^[A-Za-z0-9_]{4,64}$/

export function parseCount(raw: string): number | null {
  const m = /^([\d.,]+)\s*([KkMm])?$/.exec(raw.trim())
  if (!m) return null
  const n = Number(m[1]!.replace(",", "."))
  if (!Number.isFinite(n)) return null
  const mult = m[2] ? (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1
  return Math.round(n * mult)
}

/** Message numbers and their views on one t.me/s page, in page order. */
export function parsePreviewPage(html: string, channel: string): { id: number; views: number }[] {
  const out: { id: number; views: number }[] = []
  const parts = html.split(/(?=<div class="tgme_widget_message_wrap)/)
  const postRe = new RegExp(`data-post="${channel}/(\\d+)"`, "i")
  for (const part of parts) {
    const id = postRe.exec(part)?.[1]
    const v = /class="tgme_widget_message_views">([^<]+)</.exec(part)?.[1]
    if (!id || !v) continue
    const views = parseCount(v)
    if (views !== null) out.push({ id: Number(id), views })
  }
  return out
}

export async function telegramViews(channel: string, opts: { fetch?: typeof fetch; maxPages?: number; oldestId?: number } = {}): Promise<ViewsResult> {
  if (!CHANNEL_RE.test(channel)) throw new Error(`not a public Telegram channel username: ${channel}`)
  const doFetch = opts.fetch ?? fetch
  const maxPages = opts.maxPages ?? 30
  const views = new Map<number, number>()
  let before: number | null = null
  let pages = 0
  let complete = false
  while (pages < maxPages) {
    const url = `https://t.me/s/${channel}${before ? `?before=${before}` : ""}`
    const res = await doFetch(url, { headers: { "user-agent": "seomeow-avatar/0.1 (+https://github.com/seo-meow/seomeow-open)" }, signal: AbortSignal.timeout(15_000) })
    if (!res.ok) throw new Error(`t.me answered HTTP ${res.status} for ${url}`)
    const items = parsePreviewPage(await res.text(), channel)
    pages++
    if (items.length === 0) {
      complete = true
      break
    }
    for (const it of items) views.set(it.id, it.views)
    const min = Math.min(...items.map((i) => i.id))
    if (min <= 1 || (opts.oldestId !== undefined && min <= opts.oldestId) || (before !== null && min >= before)) {
      complete = true
      break
    }
    before = min
  }
  return { source: `https://t.me/s/${channel}`, views, pages, complete }
}
