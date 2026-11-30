import { copyText, setMobileNav, syncThemeToggle, toggleTheme } from "./chrome.js"

/**
 * Script of the doc pages (dist/docs/*.html, built by site/scripts/docs.ts): theme toggle,
 * mobile menu, Escape, and the copy buttons next to code blocks. Works without it too: the page
 * is static HTML.
 */

function start(): void {
  syncThemeToggle()
  document.querySelector("[data-theme-toggle]")?.addEventListener("click", toggleTheme)
  document.querySelector("[data-nav-toggle]")?.addEventListener("click", (event) => {
    const button = event.currentTarget as HTMLElement
    setMobileNav(button.getAttribute("aria-expanded") !== "true")
  })
  document.addEventListener("keydown", (event) => {
    const toggle = document.querySelector<HTMLButtonElement>("[data-nav-toggle]")
    if (event.key === "Escape" && toggle?.getAttribute("aria-expanded") === "true") {
      setMobileNav(false)
      toggle.focus()
    }
  })
  document.addEventListener("click", (event) => {
    const copy = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-copy]")
    if (!copy) return
    const source = copy.parentElement?.querySelector("code")
    const label = copy.dataset.label ?? copy.textContent ?? ""
    copy.dataset.label = label
    void copyText(source?.textContent ?? "").then((ok) => {
      copy.textContent = ok ? (copy.dataset.copied ?? label) : (copy.dataset.failed ?? label)
      if (!ok && source) {
        const range = document.createRange()
        range.selectNodeContents(source)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      setTimeout(() => (copy.textContent = label), 2000)
    })
  })
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true })
else start()
