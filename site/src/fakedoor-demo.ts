/**
 * Fake-door counting on the demo pages (dist/demo/*): the build adds this script to every demo page
 * (site/scripts/build.ts, injectDemoTracker). A press of a link back to the marketplace
 * ("Запусти у себя", "Подключить к своему каналу": #/ext/<id>?open=setup) or to seomeow.com sends one
 * `demo-cta` event; the marketplace then shows the popup when it opens the link (open=setup ->
 * demo-setup). The demo pages keep their own look: no popup here, no styles.
 */
import { FEEDBACK_API_BASE } from "./config.js"
import { buildEvent, sendEvent } from "./fakedoor.js"
import type { Lang } from "./i18n.js"

/** The demo link's extension: #/ext/<id> in its address, else the demo folder (/demo/<id>/). */
export function demoExt(href: string, pagePath: string): string | null {
  const fromHash = href.match(/#\/ext\/([a-z0-9-]+)/)
  if (fromHash?.[1]) return fromHash[1]
  const fromPath = pagePath.match(/\/demo\/([a-z0-9-]+)\//)
  return fromPath?.[1] ?? null
}

/** Is this link one of the demo's calls to action (back to the marketplace or to SeoMeow)? */
export function isDemoCta(link: HTMLAnchorElement): boolean {
  if (link.hasAttribute("data-track") || link.hasAttribute("data-connect")) return true
  const href = link.getAttribute("href") ?? ""
  if (/#\/ext\/[a-z0-9-]+/.test(href)) return true
  try {
    const url = new URL(link.href)
    return url.hostname === "seomeow.com" || url.hostname === "www.seomeow.com" || (url.hostname === "t.me" && url.pathname === "/seomeowbot")
  } catch {
    return false
  }
}

export function wireDemoTracker(doc: Document = document, beacon?: Pick<Navigator, "sendBeacon">, base: string | null = FEEDBACK_API_BASE): void {
  doc.addEventListener(
    "click",
    (event) => {
      const link = (event.target as HTMLElement | null)?.closest?.<HTMLAnchorElement>("a[href]")
      if (!link || !isDemoCta(link)) return
      const lang: Lang = (doc.documentElement.lang || "ru").startsWith("en") ? "en" : "ru"
      const ext = demoExt(link.getAttribute("href") ?? "", doc.location.pathname)
      const evt = buildEvent({ type: "click", button: "demo-cta", ext, gated: false }, { href: doc.location.href, referrer: doc.referrer, lang })
      sendEvent(evt, base, beacon)
    },
    true,
  )
}

if (typeof window !== "undefined" && !(globalThis as { __SEOMEOW_SITE_TEST__?: boolean }).__SEOMEOW_SITE_TEST__) {
  wireDemoTracker()
}
