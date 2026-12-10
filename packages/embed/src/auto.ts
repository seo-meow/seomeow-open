import { defineSeoMeowFeed, TAG_NAME } from "./feed.js"

/**
 * Script-tag entry:
 *   <script src=".../seomeow-embed.js" data-channel="username" data-limit="5" data-theme="auto" data-lang="ru" async></script>
 * Inserts <seomeow-feed> right after the script tag, or into `data-target` (a CSS selector) when given.
 * Without data-channel it only registers the element.
 */
export function autoInit(script: HTMLScriptElement | null): HTMLElement | null {
  defineSeoMeowFeed()
  const channel = script?.dataset.channel
  if (!script || !channel) return null
  const feed = document.createElement(TAG_NAME)
  feed.setAttribute("channel", channel)
  for (const name of ["limit", "theme", "lang"] as const) {
    const value = script.dataset[name]
    if (value) feed.setAttribute(name, value)
  }
  const target = script.dataset.target ? document.querySelector(script.dataset.target) : null
  if (target) target.append(feed)
  else script.after(feed)
  return feed
}

autoInit(document.currentScript as HTMLScriptElement | null)
